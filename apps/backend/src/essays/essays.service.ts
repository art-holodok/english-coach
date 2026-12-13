import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { z } from 'zod';
import { DistillJobEntity } from '../errors/entities/distill-job.entity';
import { ErrorEventEntity } from '../errors/entities/error-event.entity';
import { ErrorTopicsService } from '../errors/error-topics.service';
import { DistillService } from '../errors/distill.service';
import { ProgressService } from '../errors/progress.service';
import { countWords } from '../errors/distill.prompt';
import { EXTRACT_INPUT_MAX } from '../lexemes/extraction.prompt';
import {
  LexemeCandidatesService,
  dialogueSentences,
  type LexemeCandidatesResult,
} from '../lexemes/lexeme-candidates.service';
import { fallbackModel } from '../llm/llm-catalog';
import { LlmService } from '../llm/llm.service';
import type { LlmMessage } from '../llm/llm.types';
import { ProfileService } from '../profile/profile.service';
import { SettingsService } from '../settings/settings.service';
import { ESSAY_RECENT_TOPICS, ESSAY_TOPIC_MAX, ESSAY_TEXT_MAX, ESSAY_MIN_WORDS } from './essay.limits';
import { ESSAYS_DEFAULT_LIMIT, type CreateEssayDto, type ListEssaysQueryDto, type SubmitEssayDto, type UpdateEssayDto } from './dto/essay.dto';
import { EssayEntity, type EssayStatus, type EssayTopicSource } from './entities/essay.entity';
import {
  TOPIC_MAX_TOKENS,
  TOPIC_TEMPERATURE,
  buildEssayTopicMessages,
  normalizeTargetWords,
  trimHint,
  type TopicFocus,
} from './prompts/topic.prompt';

/**
 * Сочинения (этап 6): тема от репетитора, черновик, разбор, лексика.
 *
 * Сервис — единственное место, где живёт сценарий сочинения:
 *  1. **тема** — `POST /api/essays/topic`: модель через `LlmService` собирает
 *     задание по профилю (уровень, цели, «темы в фокусе» из журнала ошибок);
 *  2. **черновик** — `POST /api/essays`, `PATCH /api/essays/:id`: текст хранится
 *     целиком (≤8000), правится только пока не отправлен;
 *  3. **разбор** — `POST /api/essays/:id/submit`: текст замораживается, задача
 *     дистилляции ставится фоном (`DistillService`), ошибки уходят в
 *     `error_events` (`source = 'essay'`, `source_id = essays.id`) — поэтому
 *     прогресс и «темы в фокусе» видят сочинение без отдельной связки;
 *  4. **лексика** — `POST /api/essays/:id/lexeme-candidates`: тот же промпт и
 *     тот же контракт, что у занятия (`LexemeCandidatesService`), контекст —
 *     реальное предложение из сочинения.
 *
 * Статус разбора — **из задачи**: `GET /api/essays/:id` читает `distill_jobs` по
 * `distillJobId` (`pending → submitted`, `done → reviewed`, `failed → failed`).
 * Колонка `essays.status` — кэш для списка, её обновляет `DistillService`; так
 * список не делает N запросов в очередь и не может «зависнуть» в неверном
 * статусе надолго.
 *
 * Почему в ошибках деградации — русский текст, а не код: `DESIGN.md` §5 —
 * на экране текст для человека; код остаётся в поле `code` для отладки.
 */

/** Сочинение в списке (`GET /api/essays`) — без текста и разбора. */
export interface EssaySummary {
  id: number;
  topic: string;
  /** `llm` — тема от репетитора, `manual` — вписана владельцем. */
  topicSource: EssayTopicSource;
  status: EssayStatus;
  wordCount: number;
  /** Сколько ошибок нашлось в журнале (`error_events` по этому сочинению). */
  errorCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Одна ошибка в разборе: тема с подписью и «как было → как надо». */
export interface EssayErrorItem {
  id: number;
  topic: string;
  topicLabelRu: string;
  excerpt: string;
  correction: string;
  confidence: number;
  createdAt: string;
}

/**
 * Что сказать про неудачный разбор.
 *
 * `message` — готовый русский текст для экрана: коды провайдера («403»,
 * `llm_unavailable`) владельцу ничего не говорят, а он должен понять, что делать.
 */
export interface EssayFailure {
  code: string;
  message: string;
}

/** Ответ `GET /api/essays/:id` — сочинение целиком и его разбор. */
export interface EssayDetail extends EssaySummary {
  text: string;
  /** Подсказка репетитора к теме (если тема была от модели). */
  hint: string | null;
  /** Сколько слов просил репетитор (80–150); `null` — тема была ручной. */
  targetWords: number | null;
  feedback: string | null;
  errors: EssayErrorItem[];
  /** `null` — разбор не падал; иначе код и понятный текст. */
  failure: EssayFailure | null;
  /** `true` — можно нажать «Разобрать снова»/«Попробовать снова». */
  canRetry: boolean;
}

/** Ответ `GET /api/essays` — список с листанием. */
export interface EssayList {
  items: EssaySummary[];
  total: number;
  limit: number;
  offset: number;
}

/** Ответ `POST /api/essays/topic` — задание от репетитора. */
export interface EssayTopicSuggestion {
  topic: string;
  hint: string;
  targetWords: number;
}

/** Схема ответа модели: строгая по полям, мягкая к имени `target_words`. */
const essayTopicSchema = z.object({
  topic: z.string().optional(),
  hint: z.string().optional(),
  target_words: z.union([z.number(), z.string()]).optional(),
  targetWords: z.union([z.number(), z.string()]).optional(),
});

/**
 * Коды шлюза → HTTP-статус и русский текст.
 *
 * `503` — модель недоступна (на экране остаётся ручной ввод темы), `429` —
 * дневной лимит токенов, `502` — модель ответила не по формату. Это не ошибка
 * приложения: без LLM сочинение всё равно можно написать руками.
 */
const TOPIC_LLM_ERRORS: Record<string, { status: number; message: string }> = {
  llm_budget_exceeded: {
    status: 429,
    message:
      'Дневной лимит токенов исчерпан — тема от репетитора вернётся завтра. Пока впишите тему сами.',
  },
  llm_unavailable: {
    status: 503,
    message: 'Репетитор сейчас не отвечает. Впишите тему сами или попробуйте через минуту.',
  },
  llm_model_unavailable: {
    status: 503,
    message: 'Выбранная модель недоступна. Повторите — сервер попробует другую.',
  },
  llm_invalid_json: {
    status: 502,
    message: 'Модель ответила не по формату. Попробуйте ещё раз или впишите тему сами.',
  },
  llm_paid_model_forbidden: {
    status: 503,
    message: 'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  },
};

/** Тексты для `failed`: тот же принцип — что случилось и что делать. */
const ESSAY_FAILURE_MESSAGES: Record<string, string> = {
  llm_unavailable: 'Модель не ответила — разбор не получился. Нажмите «Попробовать снова».',
  llm_model_unavailable: 'Выбранная модель стала недоступна. Попробуйте снова — возьмём другую.',
  llm_budget_exceeded: 'Дневной лимит токенов исчерпан — разбор вернётся завтра. Текст сохранён.',
  llm_invalid_json: 'Модель ответила не по формату. Попробуйте разобрать ещё раз.',
  llm_paid_model_forbidden: 'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
};

/** Сколько символов технической причины отдаём в `details` (как в чате). */
const ERROR_DETAILS_MAX = 200;

/** `null` вместо «Invalid Date»: даты уходят на клиент строками ISO. */
function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Статус с учётом задачи разбора.
 *
 * Задача — источник правды: `pending` значит «отправлено и ждёт воркера», даже
 * если кэш в колонке отстал. Нет задачи — доверяем колонке (`draft`).
 */
export function resolveEssayStatus(
  stored: EssayStatus,
  job: Pick<DistillJobEntity, 'status'> | null,
): EssayStatus {
  if (!job) return stored;
  if (job.status === 'done') return 'reviewed';
  if (job.status === 'failed') return 'failed';
  return 'submitted';
}

/** Понятная причина неудачи: код берём из `lastError`, текст — из словаря. */
export function essayFailure(job: Pick<DistillJobEntity, 'status' | 'lastError'> | null): EssayFailure | null {
  if (!job || job.status !== 'failed') return null;

  const code = String(job.lastError ?? '').split(':')[0].trim() || 'llm_unavailable';
  return {
    code,
    message: ESSAY_FAILURE_MESSAGES[code] ?? 'Разбор не получился. Нажмите «Попробовать снова».',
  };
}

/** Ошибка шлюза → HTTP-ответ с кодом и русским текстом (без стектрейса). */
function topicLlmError(code: string, details: string): HttpException {
  const mapped = TOPIC_LLM_ERRORS[code] ?? TOPIC_LLM_ERRORS.llm_unavailable;
  return new HttpException(
    {
      code,
      message: mapped.message,
      details: String(details ?? '').slice(0, ERROR_DETAILS_MAX),
    },
    mapped.status,
  );
}

@Injectable()
export class EssaysService {
  private readonly logger = new Logger(EssaysService.name);

  constructor(
    @InjectRepository(EssayEntity)
    private readonly essays: Repository<EssayEntity>,
    // Очередь разбора и журнал — только на чтение: ставит задачи и пишет события
    // `DistillService`, здесь мы показываем их итог.
    @InjectRepository(DistillJobEntity)
    private readonly jobs: Repository<DistillJobEntity>,
    @InjectRepository(ErrorEventEntity)
    private readonly events: Repository<ErrorEventEntity>,
    private readonly distill: DistillService,
    private readonly topics: ErrorTopicsService,
    private readonly progress: ProgressService,
    private readonly profile: ProfileService,
    private readonly settings: SettingsService,
    private readonly llm: LlmService,
    private readonly candidates: LexemeCandidatesService,
  ) {}

  // ---------------------------------------------------------------------------
  // Список и деталь
  // ---------------------------------------------------------------------------

  /** `GET /api/essays` — сочинения владельца, свежие сверху. */
  async list(query: ListEssaysQueryDto): Promise<EssayList> {
    const limit = query.limit ?? ESSAYS_DEFAULT_LIMIT;
    const offset = query.offset ?? 0;

    const [rows, total] = await this.essays.findAndCount({
      order: { createdAt: 'DESC', id: 'DESC' },
      take: limit,
      skip: offset,
    });

    if (rows.length === 0) return { items: [], total, limit, offset };

    const ids = rows.map((row) => row.id);

    // Два агрегата на всю страницу вместо N+1: задачи разбора и число ошибок.
    const [jobs, counts] = await Promise.all([
      this.jobs.find({ where: { source: 'essay', sourceId: In(ids) } }),
      this.events
        .createQueryBuilder('e')
        .select('e.source_id', 'sourceId')
        .addSelect('COUNT(*)', 'count')
        .where('e.source = :source', { source: 'essay' })
        .andWhere('e.source_id IN (:...ids)', { ids })
        .groupBy('e.source_id')
        .getRawMany<{ sourceId: number | string; count: number | string }>(),
    ]);

    const jobByEssay = new Map(jobs.map((job) => [job.sourceId, job]));
    const errorsByEssay = new Map(
      counts.map((row) => [Number(row.sourceId), Number(row.count ?? 0)]),
    );

    return {
      items: rows.map((row) => {
        const found = jobByEssay.get(row.id) ?? null;
        // Задача «своя» только если её id записан в сочинении: у легаси-id могли
        // остаться чужие задачи разбора (см. `jobFor`).
        const job = found && found.id === row.distillJobId ? found : null;
        return this.toSummary(row, job, errorsByEssay.get(row.id) ?? 0);
      }),
      total,
      limit,
      offset,
    };
  }

  /** `GET /api/essays/:id` — сочинение, разбор с подписями тем и статус. */
  async detail(id: number): Promise<EssayDetail> {
    const essay = await this.requireEssay(id);
    const job = await this.jobFor(essay);

    const [events, labels] = await Promise.all([
      this.events.find({
        where: { source: 'essay', sourceId: essay.id },
        order: { createdAt: 'DESC', id: 'DESC' },
      }),
      this.topics.labels(),
    ]);

    const errors: EssayErrorItem[] = events.map((event) => ({
      id: event.id,
      topic: event.topicCode,
      topicLabelRu: labels.get(event.topicCode) ?? event.topicCode,
      excerpt: String(event.excerpt ?? ''),
      correction: String(event.correction ?? ''),
      confidence: Number(event.confidence ?? 0),
      createdAt: toIso(event.createdAt) ?? new Date(0).toISOString(),
    }));

    const status = resolveEssayStatus(essay.status, job);

    return {
      ...this.toSummary(essay, job, errors.length),
      text: String(essay.text ?? ''),
      hint: essay.hint ?? null,
      targetWords: essay.targetWords ?? null,
      feedback: essay.feedback ? String(essay.feedback) : null,
      errors,
      failure: essayFailure(job),
      canRetry: status === 'failed' || status === 'reviewed',
    };
  }

  // ---------------------------------------------------------------------------
  // Черновик
  // ---------------------------------------------------------------------------

  /** `POST /api/essays` — новый черновик (тема обязательна, текст можно позже). */
  async create(dto: CreateEssayDto): Promise<EssayDetail> {
    const text = String(dto.text ?? '').slice(0, ESSAY_TEXT_MAX);

    const essay = await this.essays.save(
      this.essays.create({
        topic: dto.topic,
        topicSource: dto.topicSource ?? 'manual',
        text,
        wordCount: countWords(text),
        status: 'draft',
        hint: dto.hint ? trimHint(dto.hint) : null,
        targetWords: dto.targetWords ?? null,
      }),
    );

    return this.detail(essay.id);
  }

  /**
   * `PATCH /api/essays/:id` — правка черновика.
   *
   * Только `draft`: после отправки текст заморожен, иначе разбор разойдётся с
   * тем, что видит владелец. Черновик правится сколько угодно — экран сохраняет
   * текст по debounce, чтобы он не терялся при случайном закрытии.
   */
  async update(id: number, dto: UpdateEssayDto): Promise<EssayDetail> {
    const essay = await this.requireEssay(id);
    const rawJob = await this.rawJobFor(essay.id);
    const job = essay.distillJobId && rawJob?.id === essay.distillJobId ? rawJob : null;
    const status = resolveEssayStatus(essay.status, job);

    if (status !== 'draft') {
      throw new ConflictException({
        code: 'essay_not_draft',
        message: 'Сочинение уже отправлено на разбор — текст заморожен. Создайте новое сочинение.',
      });
    }

    const patch: Partial<EssayEntity> = { updatedAt: new Date() };
    if (dto.topic !== undefined) patch.topic = dto.topic;
    if (dto.topicSource !== undefined) patch.topicSource = dto.topicSource;
    if (dto.text !== undefined) {
      patch.text = dto.text.slice(0, ESSAY_TEXT_MAX);
      patch.wordCount = countWords(patch.text);
    }

    await this.essays.update(essay.id, patch);
    return this.detail(essay.id);
  }

  // ---------------------------------------------------------------------------
  // Отправка на разбор
  // ---------------------------------------------------------------------------

  /**
   * `POST /api/essays/:id/submit` — заморозить текст и поставить разбор.
   *
   * Правила:
   *  - меньше 30 слов → `400` с подсказкой («добавьте ещё N»): на коротком
   *    тексте разбор ничего не покажет, а статистику испортит;
   *  - задача уже в очереди → отвечаем текущим состоянием (двойной клик не
   *    плодит задачи и не тратит токены);
   *  - разобрано → `409` (кнопка «Разобрать снова» шлёт `force: true` и создаёт
   *    новую задачу; ошибки при этом остаются, дубли отсекает ключ журнала);
   *  - `failed` → новая задача (кнопка «Попробовать снова»).
   */
  async submit(id: number, dto: SubmitEssayDto): Promise<EssayDetail> {
    const essay = await this.requireEssay(id);
    const text = String(essay.text ?? '').trim();
    const words = countWords(text);

    if (!text) {
      throw new BadRequestException({
        code: 'essay_empty',
        message: 'Сочинение пустое — напишите текст и отправьте ещё раз.',
      });
    }

    if (words < ESSAY_MIN_WORDS) {
      throw new BadRequestException({
        code: 'essay_too_short',
        message:
          `Слишком коротко: ${words} слов из ${ESSAY_MIN_WORDS}. ` +
          `Добавьте ещё ${ESSAY_MIN_WORDS - words} — на коротком тексте разбор ничего не покажет.`,
      });
    }

    const rawJob = await this.rawJobFor(essay.id);
    const job = essay.distillJobId && rawJob?.id === essay.distillJobId ? rawJob : null;
    const status = resolveEssayStatus(essay.status, job);

    // Уже в очереди: повторный клик не создаёт вторую задачу.
    if (job && job.status === 'pending') return this.detail(essay.id);

    if (status === 'reviewed' && !dto.force) {
      throw new ConflictException({
        code: 'essay_already_reviewed',
        message: 'Это сочинение уже разобрано. Откройте разбор или нажмите «Разобрать снова».',
      });
    }

    // Повторный разбор — снятие прежней задачи: уникальный ключ `(source, sourceId)`
    // иначе не дал бы поставить новую. `rawJob` в том числе ловит чужую легаси-задачу
    // с тем же id (её текст — не текст этого сочинения).
    const queued = rawJob
      ? await this.distill.reenqueueEssay(essay.id, text)
      : await this.distill.enqueueEssay(essay.id, text);

    await this.essays.update(essay.id, {
      text,
      wordCount: words,
      status: 'submitted',
      distillJobId: queued.jobId ?? null,
      // Новый разбор — новый отзыв: старый относился к прежнему тексту/модели.
      feedback: null,
      updatedAt: new Date(),
    });

    return this.detail(essay.id);
  }

  /**
   * `DELETE /api/essays/:id` — физическое удаление сочинения.
   *
   * Вместе с ним уходят его задача разбора и события журнала: `excerpt` — это
   * дословные фрагменты удалённого текста, держать их после удаления
   * бессмысленно (и неприятно), а витрина прогресса пересчитывается из журнала.
   * Мягкое удаление здесь не нужно: сочинение не влияет на расписание повторений.
   */
  async remove(id: number): Promise<{ ok: true; id: number }> {
    const essay = await this.requireEssay(id);

    await this.essays.delete(essay.id);
    await Promise.all([
      this.jobs.delete({ source: 'essay', sourceId: essay.id }),
      this.events.delete({ source: 'essay', sourceId: essay.id }),
    ]);

    this.logger.log(`Сочинение #${essay.id} удалено вместе с задачей разбора и событиями`);
    return { ok: true, id: essay.id };
  }

  // ---------------------------------------------------------------------------
  // Тема от репетитора
  // ---------------------------------------------------------------------------

  /**
   * `POST /api/essays/topic` — тема, подсказка и объём от модели.
   *
   * Без ключа/прокси ручка честно отвечает `503`: экран оставляет ручной ввод
   * темы, сочинение пишется всё равно. Фокус берём из того же расчёта, что
   * витрина прогресса (правило ядра D29), — тема тренирует текущие слабые места.
   */
  async topic(): Promise<EssayTopicSuggestion> {
    const profile = await this.profile.get();
    const [focus, recent] = await Promise.all([this.focusTopics(), this.recentTopics()]);

    const messages = buildEssayTopicMessages(
      { level: profile.level, goals: profile.goals, methodNotes: profile.method?.notes },
      focus,
      recent,
    );

    const data = await this.requestTopic(messages);

    const topic = String(data.topic ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, ESSAY_TOPIC_MAX);

    // Тема — единственное обязательное поле: без неё создавать черновик не с чем.
    if (!topic) {
      throw new HttpException(
        {
          code: 'llm_invalid_json',
          message: 'Модель не придумала тему. Попробуйте ещё раз или впишите тему сами.',
        },
        502,
      );
    }

    return {
      topic,
      hint:
        trimHint(data.hint) ||
        'Напишите 3–5 абзацев: вступление, два аргумента с примерами и вывод.',
      targetWords: normalizeTargetWords(data.target_words ?? data.targetWords),
    };
  }

  // ---------------------------------------------------------------------------
  // Лексика из сочинения
  // ---------------------------------------------------------------------------

  /**
   * `POST /api/essays/:id/lexeme-candidates` — слова из сочинения.
   *
   * Тот же промпт и тот же ответ, что у занятия: диалог предпросмотра на фронте
   * один, сохранение — по одному `POST /api/lexemes` (карточки создаются сами).
   * Контекст кандидата ищется в предложениях **этого текста**, а не выдумывается
   * моделью. Пустое сочинение — не ошибка: `emptyReason = 'no_messages'`.
   */
  async lexemeCandidates(id: number): Promise<LexemeCandidatesResult> {
    const essay = await this.requireEssay(id);
    const text = String(essay.text ?? '').slice(0, EXTRACT_INPUT_MAX);

    if (!text.trim()) return { candidates: [], emptyReason: 'no_messages' };

    return this.candidates.extract({
      source: 'essay',
      text,
      sentences: dialogueSentences([{ role: 'user', content: text }]),
      label: `сочинения #${essay.id}`,
    });
  }

  // ---------------------------------------------------------------------------
  // Внутреннее
  // ---------------------------------------------------------------------------

  private async requireEssay(id: number): Promise<EssayEntity> {
    const essay = await this.essays.findOne({ where: { id } });
    if (!essay) {
      throw new NotFoundException({ code: 'essay_not_found', message: 'Сочинение не найдено' });
    }
    return essay;
  }

  /**
   * Задача разбора этого сочинения — **только если она записана в нём**.
   *
   * У легаси-сочинений (`POST /api/progress/essay` до появления таблицы) id
   * выдавал журнал задач, а после миграции id сочинений могут с ними
   * пересечься: у такой чужой задачи другой текст и другой статус. Своя задача
   * поэтому проверяется по `distillJobId` (её ставит `EssaysService`/легаси-ручка).
   */
  private async jobFor(essay: EssayEntity): Promise<DistillJobEntity | null> {
    if (!essay.distillJobId) return null;

    const job = await this.rawJobFor(essay.id);
    return job && job.id === essay.distillJobId ? job : null;
  }

  /** Любая задача с этим `sourceId` (в т.ч. чужая легаси-задача) — для пересоздания. */
  private async rawJobFor(essayId: number): Promise<DistillJobEntity | null> {
    return this.jobs.findOne({ where: { source: 'essay', sourceId: essayId } });
  }

  /** «Темы в фокусе» (≤2) для промпта темы; ошибка расчёта не ломает тему. */
  private async focusTopics(): Promise<TopicFocus[]> {
    try {
      const focus = await this.progress.focus();
      return focus.slice(0, 2).map((item) => ({ code: item.code, labelRu: item.labelRu }));
    } catch (e) {
      this.logger.warn(`Тема сочинения: фокус не посчитался (${this.message(e)})`);
      return [];
    }
  }

  /** Последние темы владельца: репетитор не должен повторяться. */
  private async recentTopics(): Promise<string[]> {
    const rows = await this.essays.find({
      select: { topic: true },
      order: { id: 'DESC' },
      take: ESSAY_RECENT_TOPICS,
    });
    return rows.map((row) => String(row.topic ?? '')).filter((topic) => topic.length > 0);
  }

  /**
   * Структурированный вызов модели с повтором на дефолтной модели каталога.
   *
   * Модель — «мозг программы» (`settings.llm.brain`): тема просит строгий JSON.
   * Если выбранную модель сняли с производства (404 → `llm_model_unavailable`),
   * повторяем один раз на дефолтной модели каталога — это смена модели, а не
   * ошибка генерации.
   */
  private async requestTopic(messages: LlmMessage[]): Promise<z.infer<typeof essayTopicSchema>> {
    const brain = (await this.settings.getLlm()).brain;
    const models: string[] = brain ? [brain] : [];

    let lastCode = 'llm_unavailable';
    let lastMessage = 'Модель не ответила';

    for (let attempt = 0; attempt < Math.max(models.length, 1); attempt += 1) {
      const model = models[attempt];

      const result = await this.llm.json({
        schema: essayTopicSchema,
        messages,
        temperature: TOPIC_TEMPERATURE,
        maxTokens: TOPIC_MAX_TOKENS,
        purpose: 'essay_topic',
        ...(model ? { model } : {}),
      });

      if (result.ok === true) return result.data;

      lastCode = result.code;
      lastMessage = result.message;

      if (result.code === 'llm_model_unavailable' && model) {
        const next = fallbackModel('brain', model);
        if (!models.includes(next)) {
          models.push(next);
          this.logger.warn(`Тема сочинения: модель ${model} недоступна — повторяю на ${next}`);
          continue;
        }
      }

      break;
    }

    // Профиль и цели владельца в лог не пишем (D27): только код отказа.
    this.logger.warn(`Тема сочинения: status=error code=${lastCode}`);
    throw topicLlmError(lastCode, lastMessage);
  }

  /** Строка списка из сущности и её задачи разбора. */
  private toSummary(
    essay: EssayEntity,
    job: Pick<DistillJobEntity, 'status'> | null,
    errorCount: number,
  ): EssaySummary {
    return {
      id: essay.id,
      topic: String(essay.topic ?? ''),
      topicSource: essay.topicSource,
      status: resolveEssayStatus(essay.status, job),
      wordCount: Number(essay.wordCount ?? 0),
      errorCount,
      createdAt: toIso(essay.createdAt) ?? new Date(0).toISOString(),
      updatedAt: toIso(essay.updatedAt) ?? toIso(essay.createdAt) ?? new Date(0).toISOString(),
    };
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
