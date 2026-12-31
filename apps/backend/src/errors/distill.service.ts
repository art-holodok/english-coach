import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { In, Repository } from 'typeorm';
import { z } from 'zod';
import { EssayEntity } from '../essays/entities/essay.entity';
import { LlmService } from '../llm/llm.service';
import { fallbackModel } from '../llm/llm-catalog';
import { ProfileService } from '../profile/profile.service';
import { SettingsService } from '../settings/settings.service';
import { DistillJobEntity } from './entities/distill-job.entity';
import { ErrorEventEntity } from './entities/error-event.entity';
import { ErrorTopicsService } from './error-topics.service';
import {
  CONFIDENCE_THRESHOLD,
  DISTILL_ERRORS_MAX,
  DISTILL_FEEDBACK_MAX,
  DISTILL_MAX_TOKENS,
  DISTILL_TEXT_MAX,
  EXCERPT_MAX,
  buildDistillMessages,
  countWords,
} from './distill.prompt';
import {
  LevelService,
  combineLevelSignals,
  signalFromErrorRate,
  type LevelSignal,
} from './level.service';

/** Источники ошибок (D29): чат, продуктивное повторение, сочинение, отработка. */
export const DISTILL_SOURCES = ['chat', 'review', 'essay', 'drill', 'scenario'] as const;
export type DistillSource = (typeof DISTILL_SOURCES)[number];

/** Сколько попыток даём, прежде чем задача станет `failed`. */
export const DISTILL_MAX_ATTEMPTS = 3;

/** Период воркера: задачи разбора — фон, спешить некуда. */
const WORKER_INTERVAL_MS = 15_000;

/** Первый проход после старта: не ждём полного интервала (рестарт = ретрай). */
const WORKER_FIRST_RUN_MS = 2_500;

/** Сколько задач берём за один проход — чтобы не держать цикл бесконечно. */
const WORKER_BATCH = 5;

/**
 * Схема ответа модели — **строгая по смыслу, мягкая по форме**.
 *
 * Всё, что не описано, отбрасывается Zod'ом; отсутствующие поля — норма
 * (free-модели часто отвечают частично). Неизвестные темы, лишние ошибки,
 * пустые фразы и мусорную уверенность чистит пост-обработка ниже, а не схема:
 * иначе «почти правильный» ответ пропадал бы целиком.
 */
const distillResponseSchema = z.object({
  errors: z
    .array(
      z.object({
        topic: z.string().optional(),
        excerpt: z.string().optional(),
        correction: z.string().optional(),
        confidence: z.union([z.number(), z.string()]).optional(),
      }),
    )
    .optional(),
  level_signal: z.enum(['lower', 'same', 'higher']).optional(),
  lexicon_notes: z
    .array(z.object({ lexeme: z.string(), verdict: z.enum(['using', 'shaky', 'new']) }))
    .optional(),
  /**
   * Общий отзыв о тексте — просим только у сочинения (`options.feedback`),
   * но принимаем и молча игнорируем у остальных источников: скупой ответ
   * модели не должен пропадать из-за лишнего поля.
   */
  feedback: z.string().optional(),
});

type DistillResponse = z.infer<typeof distillResponseSchema>;

/** Ошибка после пост-обработки — то, что реально попадёт в `error_events`. */
export interface CleanError {
  topicCode: string;
  excerpt: string;
  correction: string;
  confidence: number;
  excerptHash: string;
}

/** Результат пост-обработки ответа модели. */
export interface CleanDistillation {
  errors: CleanError[];
  levelSignal?: LevelSignal;
  /** Общий отзыв модели о тексте (есть только у сочинений); пустой — `undefined`. */
  feedback?: string;
  /** Сколько ошибок отброшено (неизвестная тема, дубль, пустая фраза) — для лога. */
  dropped: number;
}

/** Нормализация фразы для дедупликации: без регистра и лишних пробелов. */
export function normalizeExcerpt(text: string): string {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** SHA-1 нормализованной фразы — часть уникального ключа идемпотентности. */
export function excerptHash(normalized: string): string {
  return createHash('sha1').update(normalized, 'utf8').digest('hex');
}

/** Обрезка по 200 символов без разрыва «на самом интересном» (по слову). */
function truncateText(text: string, limit = EXCERPT_MAX): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;

  const cut = flat.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > limit / 2 ? cut.slice(0, lastSpace) : cut).trim();
}

/** Уверенность: число или строка, границы 0..1, мусор → 0.5 (ниже порога фокуса). */
function normalizeConfidence(value: unknown): number {
  const raw = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(raw)) return 0.5;
  return Math.max(0, Math.min(1, raw));
}

/**
 * Пост-обработка ответа модели (правила `docs/tutor/30-ai-and-agents.md`):
 *  - `topic` вне справочника → отбросить (модель не имеет права изобретать темы);
 *  - пустой `excerpt` → отбросить (событие без примера бесполезно);
 *  - дубли по нормализованному `excerpt` → схлопнуть (оставляем более уверенный);
 *  - `excerpt`/`correction` обрезать по 200;
 *  - больше 5 ошибок → оставить 5 самых уверенных (потолок вклада одного источника);
 *  - `confidence < 0.6` **не** выбрасываем: событие сохраняется, но в фокус и в
 *    оценку уровня не идёт (решает `progress.service.ts`/`level.service.ts`).
 *
 * Функция чистая (без БД и сети) — её же проверяют временные скрипты.
 */
export function postProcessDistillation(
  response: DistillResponse,
  knownTopics: Set<string>,
  limit = DISTILL_ERRORS_MAX,
): CleanDistillation {
  const items = Array.isArray(response?.errors) ? response.errors : [];
  let dropped = 0;

  // Ключ — нормализованная фраза: из двух одинаковых берём более уверенную.
  const byExcerpt = new Map<string, CleanError>();

  for (const item of items) {
    const topicCode = String(item?.topic ?? '').trim().toLowerCase();
    if (!knownTopics.has(topicCode)) {
      dropped += 1;
      continue;
    }

    const normalized = normalizeExcerpt(String(item?.excerpt ?? ''));
    if (!normalized) {
      dropped += 1;
      continue;
    }

    const candidate: CleanError = {
      topicCode,
      excerpt: truncateText(String(item?.excerpt ?? '')),
      correction: truncateText(String(item?.correction ?? '')),
      confidence: normalizeConfidence(item?.confidence),
      excerptHash: excerptHash(normalized),
    };

    const existing = byExcerpt.get(normalized);
    if (!existing) {
      byExcerpt.set(normalized, candidate);
      continue;
    }

    dropped += 1;
    if (candidate.confidence > existing.confidence) byExcerpt.set(normalized, candidate);
  }

  const errors = [...byExcerpt.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, Math.max(1, limit));

  // Отзыв — одна короткая фраза: пустой или «нечего сказать» отбрасываем,
  // иначе на экране сочинения появится пустой блок.
  const feedback = truncateText(String(response?.feedback ?? ''), DISTILL_FEEDBACK_MAX);

  return {
    errors,
    levelSignal: response?.level_signal,
    ...(feedback ? { feedback } : {}),
    dropped,
  };
}

/**
 * Фоновый разбор ошибок (D29): «очередь» в таблице `distill_jobs` + воркер
 * `setInterval` в процессе backend (никаких Redis/BullMQ — D7/D16).
 *
 * Контракт с вызывающим кодом:
 *  - `enqueue(...)` — только вставка задачи; вызывается как `void ...enqueue(...)`
 *    из HTTP-хендлера, поэтому ответ пользователю **никогда не ждёт** разбора;
 *  - ошибка модели не видна пользователю: `attempts` растёт, после 3 попыток
 *    задача становится `failed` (в лог — `warn` без текста владельца), повтор —
 *    при следующем старте сервера (`requeueFailed`);
 *  - идемпотентность двойная: уникальность `(source, sourceId)` в задачах и
 *    уникальность `(sourceId, source, topicCode, excerptHash)` в событиях —
 *    повторный разбор того же источника дублей не создаёт.
 *
 * В логах — только `source`, `sourceId`, число событий, `ms` и `status`.
 */
@Injectable()
export class DistillService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DistillService.name);
  private timer: NodeJS.Timeout | null = null;
  private firstRun: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @InjectRepository(DistillJobEntity)
    private readonly jobs: Repository<DistillJobEntity>,
    @InjectRepository(ErrorEventEntity)
    private readonly events: Repository<ErrorEventEntity>,
    // Сочинения — только для статуса и отзыва: текст живёт в `EssaysService`,
    // здесь он не редактируется и повторно не читается.
    @InjectRepository(EssayEntity)
    private readonly essays: Repository<EssayEntity>,
    private readonly topics: ErrorTopicsService,
    private readonly llm: LlmService,
    private readonly profile: ProfileService,
    private readonly settings: SettingsService,
    private readonly levels: LevelService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.requeueFailed();
    } catch (e) {
      this.logger.warn(`Дистилляция: не удалось вернуть failed-задачи в работу: ${this.message(e)}`);
    }

    this.timer = setInterval(() => void this.processPending(), WORKER_INTERVAL_MS);
    this.firstRun = setTimeout(() => void this.processPending(), WORKER_FIRST_RUN_MS);
    // Таймеры не должны держать процесс живым в тестах и CLI.
    this.timer.unref?.();
    this.firstRun.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.firstRun) clearTimeout(this.firstRun);
    this.timer = null;
    this.firstRun = null;
  }

  // ---------------------------------------------------------------------------
  // Постановка задач
  // ---------------------------------------------------------------------------

  /**
   * Поставить задачу разбора. Идемпотентно по `(source, sourceId)`.
   *
   * Возвращает `created: false`, если задача уже была (повторный хук, рестарт):
   * второй раз тот же источник не разбирается, а события всё равно защищены
   * уникальным ключом.
   */
  async enqueue(input: {
    source: DistillSource;
    sourceId: number;
    text: string;
  }): Promise<{ created: boolean }> {
    const text = String(input.text ?? '').trim().slice(0, DISTILL_TEXT_MAX);
    if (!text) return { created: false };

    try {
      // Уникальный индекс всё равно не даст дубля; проверка нужна только чтобы
      // вернуть вызывающему «задача уже была».
      const existing = await this.jobs.findOne({
        where: { source: input.source, sourceId: input.sourceId },
      });
      if (existing) return { created: false };

      await this.jobs.query(
        `
          INSERT INTO "distill_jobs" (
            "source", "source_id", "status", "attempts", "last_error", "word_count", "text", "updated_at"
          )
          VALUES (?, ?, 'pending', 0, NULL, ?, ?, datetime('now'))
          ON CONFLICT ("source", "source_id") DO NOTHING
        `,
        [input.source, input.sourceId, countWords(text), text],
      );

      return { created: true };
    } catch (e) {
      // Фоновая задача не должна ломать основной сценарий (ответ чата, оценку).
      this.logger.warn(
        `Дистилляция ${input.source}#${input.sourceId}: не поставлена в очередь (${this.message(e)})`,
      );
      return { created: false };
    }
  }

  /**
   * Поставить разбор сочинения: `source = 'essay'`, `sourceId = essay.id`.
   *
   * Сочинение теперь живёт в своей таблице (`essays`), поэтому id источника
   * приходит снаружи. Прежний «MAX(source_id)+1» убран: он выдавал id из
   * пространства задач, и ошибки легаси-сочинения могли совпасть с id настоящего
   * сочинения (уникальный ключ журнала схлопнул бы разные ошибки в одну строку).
   *
   * Возвращает id задачи: `essays.distillJobId` — ссылка на очередь, а
   * `GET /api/essays/:id` читает по ней настоящий статус разбора.
   */
  async enqueueEssay(
    essayId: number,
    text: string,
  ): Promise<{ created: boolean; jobId: number | null }> {
    const sourceId = Number(essayId);
    if (!Number.isInteger(sourceId) || sourceId <= 0) return { created: false, jobId: null };

    const queued = await this.enqueue({ source: 'essay', sourceId, text });
    const job = await this.jobs.findOne({ where: { source: 'essay', sourceId } });

    return { created: queued.created, jobId: job?.id ?? null };
  }

  /**
   * Заново поставить разбор сочинения («Разобрать снова», «Попробовать снова»).
   *
   * Уникальный индекс `(source, sourceId)` не даёт второй задачи на тот же
   * источник, поэтому явный повтор — снятие прежней строки и новая постановка:
   * так `attempts` снова 0, а журнал ошибок защищён своим уникальным ключом
   * (повторный разбор не плодит дублей: `excerptHash` считается той же функцией).
   */
  async reenqueueEssay(
    essayId: number,
    text: string,
  ): Promise<{ created: boolean; jobId: number | null }> {
    const sourceId = Number(essayId);
    if (!Number.isInteger(sourceId) || sourceId <= 0) return { created: false, jobId: null };

    try {
      await this.jobs.delete({ source: 'essay', sourceId });
    } catch (e) {
      this.logger.warn(
        `Дистилляция essay#${sourceId}: прежнюю задачу снять не удалось (${this.message(e)})`,
      );
    }

    return this.enqueueEssay(sourceId, text);
  }

  // ---------------------------------------------------------------------------
  // Воркер
  // ---------------------------------------------------------------------------

  /**
   * Один проход воркера: взять до `WORKER_BATCH` задач `pending` и разобрать.
   * Возвращает число обработанных (для временных скриптов проверки).
   */
  async processPending(): Promise<number> {
    if (this.running) return 0;
    this.running = true;

    let processed = 0;
    try {
      for (let i = 0; i < WORKER_BATCH; i += 1) {
        const job = await this.jobs.findOne({
          where: { status: 'pending' },
          order: { id: 'ASC' },
        });
        if (!job) break;

        await this.process(job);
        processed += 1;
      }
    } catch (e) {
      this.logger.warn(`Дистилляция: проход воркера прервался (${this.message(e)})`);
    } finally {
      this.running = false;
    }

    return processed;
  }

  /** Вернуть `failed`-задачи в работу — «повтор при следующем запуске сервера». */
  async requeueFailed(): Promise<number> {
    // Сочинения без строки в `essays` (легаси-задачи, удалённые сочинения) не
    // воскрешаем: разбирать нечего, а каждый рестарт тратил бы на них три попытки.
    const alive = `("source" <> 'essay' OR EXISTS (SELECT 1 FROM "essays" e WHERE e."id" = "distill_jobs"."source_id"))`;

    const rows: Array<{ total: number | string }> = await this.jobs.query(
      `SELECT COUNT(*) AS total FROM "distill_jobs" WHERE "status" = 'failed' AND ${alive}`,
    );
    const count = Number(rows?.[0]?.total ?? 0);
    if (count === 0) return 0;

    await this.jobs.query(
      `
        UPDATE "distill_jobs"
        SET "status" = 'pending', "attempts" = 0, "last_error" = NULL, "updated_at" = datetime('now')
        WHERE "status" = 'failed' AND ${alive}
      `,
    );

    // Сочинения возвращаются в «отправлено»: `failed` был правдой только пока
    // задача стояла на месте, а после рестарта разбор снова в очереди.
    await this.resetFailedEssays();

    this.logger.log(`Дистилляция: возвращено в работу ${count} задач после рестарта`);
    return count;
  }

  /**
   * Снять `failed` с сочинений, чьи задачи вернулись в работу.
   *
   * Ошибка записи не пробрасывается: `GET /api/essays/:id` вычисляет статус из
   * задачи, и даже устаревшая колонка не покажет «разбор упал» на живой задаче.
   */
  private async resetFailedEssays(): Promise<void> {
    try {
      const rows: Array<{ id: number | string }> = await this.jobs.query(
        `SELECT DISTINCT "source_id" AS id FROM "distill_jobs" WHERE "source" = 'essay' AND "status" = 'pending'`,
      );
      const ids = rows.map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
      if (ids.length === 0) return;

      await this.essays.update(
        { id: In(ids), status: 'failed' },
        { status: 'submitted', updatedAt: new Date() },
      );
    } catch (e) {
      this.logger.warn(`Дистилляция: статусы сочинений не обновились (${this.message(e)})`);
    }
  }

  /** Разбор одной задачи. Ошибки не пробрасываются — задача просто остаётся pending. */
  private async process(job: DistillJobEntity): Promise<void> {
    const startedAt = Date.now();
    const tag = `${job.source}#${job.sourceId}`;

    const topics = await this.topics.active();
    if (topics.length === 0) {
      this.logger.warn(`Дистилляция ${tag}: справочник тем пуст — разбор отложен`);
      return;
    }

    const profile = await this.profile.get();
    const messages = buildDistillMessages(
      { level: profile.level, goals: profile.goals, methodNotes: profile.method?.notes },
      topics,
      job.text,
      // Общий отзыв просим только у сочинения: владельцу нужнее «что улучшить»
      // в целом, а чат и повторения живут отдельными репликами (лишние токены).
      { feedback: job.source === 'essay' },
    );

    const result = await this.distill(job, tag, messages);
    if (result === null) return;

    const knownTopics = new Set(topics.map((topic) => topic.code));
    const clean = postProcessDistillation(result, knownTopics);

    const inserted = await this.saveEvents(
      { source: job.source, sourceId: job.sourceId },
      clean.errors,
    );
    await this.markDone(job);

    // Итог разбора — в кэш статуса сочинения (список `/essays`): правду о
    // разборе всё равно знает задача, но колонке без этого не обойтись.
    await this.applyEssayOutcome(job, 'reviewed', clean.feedback);

    await this.applyLevelSignal(job, tag, clean.levelSignal, clean.errors, job.wordCount);

    this.logger.log(
      `Дистилляция ${tag}: status=done events=${inserted} dropped=${clean.dropped} ms=${Date.now() - startedAt}`,
    );
  }

  /**
   * Разбор через «мозг программы» — модель из настроек владельца.
   *
   * `settings.llm.brain` — только модели с поддержкой строгого JSON (проверяет
   * `SettingsService`), потому что дистилляция просит `response_format`.
   * Если выбранную модель сняли с производства (404 → `llm_model_unavailable`),
   * повторяем на дефолтной модели каталога: один раз, без записи в `attempts` -
   * это не ошибка разбора, а смена модели.
   */
  private async distill(
    job: DistillJobEntity,
    tag: string,
    messages: ReturnType<typeof buildDistillMessages>,
  ): Promise<DistillResponse | null> {
    const brain = (await this.settings.getLlm()).brain;
    const models: string[] = brain ? [brain] : [];

    for (const model of models) {
      const result = await this.llm.json({
        schema: distillResponseSchema,
        messages,
        temperature: 0,
        maxTokens: DISTILL_MAX_TOKENS,
        purpose: 'distill',
        ...(model ? { model } : {}),
      });

      if (result.ok === true) return result.data;

      if (result.code === 'llm_model_unavailable' && models.length < 2) {
        const next = fallbackModel('brain', model);
        this.logger.warn(
          `Дистилляция ${tag}: модель ${model} недоступна (${result.code}) — повторяю на ${next}`,
        );
        models.push(next);
        continue;
      }

      await this.failAttempt(job, tag, result.code, result.message);
      return null;
    }

    await this.failAttempt(job, tag, 'llm_unavailable', 'Не задана модель разбора');
    return null;
  }

  /**
   * Записать события ошибок в журнал **сразу** — без очереди разбора.
   *
   * Так продуктивное повторение (D26) кладёт в `error_events` то, что модель
   * нашла в ответе владельца, не дожидаясь фоновой дистилляции: ошибки видны в
   * прогрессе и отработках сразу после повторения. Дедупликация та же — уникальный
   * индекс `(sourceId, source, topicCode, excerptHash)`; когда позже тот же ответ
   * разберёт дистиллятор (страховка), дублей не появится, потому что `excerptHash`
   * считается той же функцией (`distill.service.ts`).
   *
   * Ошибки записи не пробрасываются: журнал — побочный результат, оценка уже
   * записана и не должна из-за него откатываться.
   */
  async recordErrors(input: {
    source: DistillSource;
    sourceId: number;
    errors: CleanError[];
  }): Promise<number> {
    return this.saveEvents(
      { source: input.source, sourceId: input.sourceId },
      Array.isArray(input.errors) ? input.errors : [],
    );
  }

  /** Записать события: дубли по уникальному ключу игнорируются (`orIgnore`). */
  private async saveEvents(
    where: { source: string; sourceId: number },
    errors: CleanError[],
  ): Promise<number> {
    if (errors.length === 0) return 0;

    try {
      const before = await this.events.count({ where });

      await this.events
        .createQueryBuilder()
        .insert()
        .into(ErrorEventEntity)
        .values(
          errors.map((error) => ({
            topicCode: error.topicCode,
            excerpt: error.excerpt,
            correction: error.correction,
            confidence: error.confidence,
            source: where.source,
            sourceId: where.sourceId,
            excerptHash: error.excerptHash,
          })),
        )
        .orIgnore()
        .execute();

      const after = await this.events.count({ where });
      return Math.max(0, after - before);
    } catch (e) {
      this.logger.warn(
        `Дистилляция ${where.source}#${where.sourceId}: события не записались (${this.message(e)})`,
      );
      return 0;
    }
  }

  /** Отметить задачу разобранной. Если не вышло — следующий проход повторит. */
  private async markDone(job: DistillJobEntity): Promise<void> {
    await this.jobs.update(job.id, {
      status: 'done',
      lastError: null,
      updatedAt: new Date(),
    });
  }

  /**
   * Итог разбора → статус сочинения (`essays.status` — кэш для списка).
   *
   * Прямая запись в таблицу сочинений, а не вызов `EssaysService`: `EssaysModule`
   * уже импортирует этот модуль (ставит задачи разбора), обратная зависимость
   * дала бы цикл модулей. Ошибка записи не пробрасывается — журнал уже
   * заполнен, а `GET /api/essays/:id` вычисляет статус из задачи и покажет правду.
   *
   * `feedback` — общий отзыв модели (1–2 фразы по-русски); пишется только при
   * успешном разборе: у `failed` отзыва нет, а старый не заменяется пустотой.
   */
  private async applyEssayOutcome(
    job: DistillJobEntity,
    status: 'reviewed' | 'failed',
    feedback?: string,
  ): Promise<void> {
    if (job.source !== 'essay') return;

    try {
      const patch: Partial<EssayEntity> = { status, updatedAt: new Date() };
      if (status === 'reviewed') patch.feedback = feedback ?? null;

      await this.essays.update({ id: job.sourceId }, patch);
    } catch (e) {
      this.logger.warn(
        `Дистилляция essay#${job.sourceId}: статус сочинения не обновлён (${this.message(e)})`,
      );
    }
  }

  /**
   * Ошибка разбора: `attempts + 1`, после 3 попыток — `failed`.
   *
   * В лог уходит только код шлюза и счётчик: текст владельца и тело ответа
   * провайдера здесь не печатаются (D27).
   */
  private async failAttempt(
    job: DistillJobEntity,
    tag: string,
    code: string,
    message: string,
  ): Promise<void> {
    const attempts = (job.attempts ?? 0) + 1;
    const failed = attempts >= DISTILL_MAX_ATTEMPTS;

    await this.jobs.update(job.id, {
      attempts,
      status: failed ? 'failed' : 'pending',
      lastError: `${code}: ${String(message ?? '').slice(0, 200)}`,
      updatedAt: new Date(),
    });

    if (failed) {
      this.logger.warn(
        `Дистилляция ${tag}: status=failed attempts=${attempts} code=${code} (повтор при следующем запуске)`,
      );

      // Экран сочинения покажет «разбор не удался» и кнопку «Попробовать снова»:
      // без этого статус остался бы `submitted` и опрос шёл бы вечно.
      await this.applyEssayOutcome(job, 'failed');
      return;
    }

    this.logger.warn(`Дистилляция ${tag}: status=pending attempts=${attempts} code=${code}`);
  }

  /**
   * Сигнал уровня после разбора: LLM-сигнал + плотность ошибок по весам тем.
   *
   * Ошибки с `confidence < 0.6` в оценку не идут (шум free-моделей), а сам
   * уровень сдвинет только гистерезис (`level.service.ts`).
   */
  private async applyLevelSignal(
    job: DistillJobEntity,
    tag: string,
    llmSignal: LevelSignal | undefined,
    errors: CleanError[],
    wordCount: number,
  ): Promise<void> {
    try {
      const weights = await this.topics.weights();
      const confident = errors.filter((error) => error.confidence >= CONFIDENCE_THRESHOLD);
      const weighted = confident.reduce((sum, error) => sum + (weights.get(error.topicCode) ?? 1), 0);
      const per100 = wordCount > 0 ? (weighted / wordCount) * 100 : 0;

      const signal = combineLevelSignals(llmSignal, signalFromErrorRate(per100));
      if (!signal) return;

      await this.levels.recordSignal({
        signal,
        source: job.source,
        sourceId: job.sourceId,
        reason: `плотность ошибок ${per100.toFixed(1)}/100 слов`,
      });
    } catch (e) {
      this.logger.warn(`Дистилляция ${tag}: сигнал уровня не применён (${this.message(e)})`);
    }
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
