import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SettingsService, todayDate } from '../settings/settings.service';
import { excerptHash, normalizeExcerpt } from './distill.service';
import {
  DRILL_SUCCESS_RATE,
  DRILL_TASKS_MAX,
  isAnswerCorrect,
  parseDrillRecipe,
  shuffle,
} from './drill-recipe';
import { DrillAttemptEntity } from './entities/drill-attempt.entity';
import { ErrorEventEntity } from './entities/error-event.entity';
import { ErrorTopicEntity } from './entities/error-topic.entity';
import type { AttemptDrillDto, DrillAnswerDto } from './dto/drill.dto';
import { ProgressService } from './progress.service';

/** Сколько свежих событий темы смотрим перед перемешиванием (пул заданий). */
const DRILL_POOL_SIZE = 40;

/** Задание в `GET /api/drills`: фраза с ошибкой **без** правильного ответа. */
export interface DrillTask {
  /** id реального события журнала; `null` — шаблонное задание из рецепта. */
  eventId: number | null;
  /** Индекс шаблонного задания в рецепте темы; `null` — задание из журнала. */
  templateIndex: number | null;
  /** Фраза с ошибкой (что видит ученик). */
  excerpt: string;
  /** `event` | `template` — откуда задание (подпись на экране). */
  source: 'event' | 'template';
}

/** Ответ `GET /api/drills`. */
export interface DrillTaskList {
  topic: { code: string; labelRu: string };
  tasks: DrillTask[];
}

/** Результат по одному заданию — то, что видит экран «было / стало». */
export interface DrillTaskResult {
  eventId: number | null;
  templateIndex: number | null;
  excerpt: string;
  correct: boolean;
  /** Правильный вариант (показывается только после проверки). */
  expected: string;
  yourAnswer: string;
}

/** Ответ `POST /api/drills/attempt`. */
export interface DrillAttemptResult {
  topic: { code: string; labelRu: string };
  results: DrillTaskResult[];
  /** Доля верных ответов 0..1 (успех — `score >= 0.8`). */
  score: number;
  /** Верных заданий (для подписи «4 из 5»). */
  correct: number;
  total: number;
  /** Процент верных 0..100 — для полосы прогресса. */
  percent: number;
  /** `true` — тема идёт на поправку (≥80 %). */
  success: boolean;
  /** `true` — тема закрыта: успешная отработка и новых ошибок после неё нет. */
  closed: boolean;
}

/** Карточка «Сегодня»: что отрабатывать и не отработано ли уже. */
export interface TodayDrill {
  topic: { code: string; labelRu } | null;
  /** Тема сегодня уже отработана — карточка на день исчезает. */
  drilledToday: boolean;
  /** Сегодняшняя дата `YYYY-MM-DD` (Москва). */
  date: string;
  /** Когда тему отрабатывали в последний раз (если отрабатывали). */
  lastDrillDate: string | null;
}

/** Задание, к которому привязан ответ: из журнала или из рецепта. */
interface ResolvedTask {
  eventId: number | null;
  templateIndex: number | null;
  excerpt: string;
  correction: string;
  accept: string[];
}

/**
 * Мини-отработка на своих ошибках (D29) — v1 «исправь предложение».
 *
 * Что делает:
 *  - `tasks(topic)` — до пяти заданий: реальные `error_events` темы (перемешаны,
 *    чтобы отработка не повторялась слово в слово) и добор шаблонами из
 *    `drill_recipe_json`. **Правильный ответ не отдаётся**: иначе проверка
 *    превращается в переписывание.
 *  - `attempt(dto)` — проверка с нормализацией (регистр, пробелы, финальная
 *    пунктуация) и `accept[]` из рецепта; ответ по каждому заданию, счёт и
 *    «закрыта ли тема». `correct = false` пишет **новое событие** журнала
 *    (`source = 'drill'`, `confidence = 1`) — ошибка, которую не исправили,
 *    остаётся в статистике, а не исчезает после упражнения.
 *  - `today()` — что показать карточкой на «Сегодня»: первая тема в фокусе,
 *    если её ещё не отрабатывали сегодня (`settings.drills.last`).
 *
 * Идемпотентность: `(topic, startedAt)` в `drill_attempts` — повторная отправка
 * того же результата возвращает записанный ответ и не задваивает события.
 * Ошибки, как и остальные ручки прогресса, не отдают текстов в логи (D27).
 */
@Injectable()
export class DrillsService {
  private readonly logger = new Logger(DrillsService.name);

  constructor(
    @InjectRepository(DrillAttemptEntity)
    private readonly attempts: Repository<DrillAttemptEntity>,
    @InjectRepository(ErrorEventEntity)
    private readonly events: Repository<ErrorEventEntity>,
    @InjectRepository(ErrorTopicEntity)
    private readonly topics: Repository<ErrorTopicEntity>,
    private readonly settings: SettingsService,
    private readonly progress: ProgressService,
  ) {}

  // ---------------------------------------------------------------------------
  // Задания
  // ---------------------------------------------------------------------------

  /** `GET /api/drills?topic=` — до пяти заданий по теме, без правильных ответов. */
  async tasks(topicCode: string): Promise<DrillTaskList> {
    const topic = await this.requireTopic(topicCode);

    const rows: Array<{ id: number | string; excerpt: string; correction: string }> =
      await this.events.query(
        `
          SELECT "id", "excerpt", "correction"
          FROM "error_events"
          WHERE "topic_code" = ?
          ORDER BY "created_at" DESC, "id" DESC
          LIMIT ?
        `,
        [topic.code, DRILL_POOL_SIZE],
      );

    // Дубли по фразе схлопываем: одна и та же ошибка, найденная дважды, — это
    // одно задание, а не два одинаковых подряд.
    const seen = new Set<string>();
    const candidates: ResolvedTask[] = [];
    for (const row of rows) {
      const excerpt = String(row.excerpt ?? '').trim();
      const correction = String(row.correction ?? '').trim();
      if (!excerpt || !correction) continue;

      const key = normalizeExcerpt(excerpt);
      if (seen.has(key)) continue;
      seen.add(key);

      candidates.push({
        eventId: Number(row.id),
        templateIndex: null,
        excerpt,
        correction,
        accept: [],
      });
    }

    const tasks: DrillTask[] = shuffle(candidates)
      .slice(0, DRILL_TASKS_MAX)
      .map((item) => ({
        eventId: item.eventId,
        templateIndex: null,
        excerpt: item.excerpt,
        source: 'event' as const,
      }));

    // Журнал короче пяти заданий — добираем шаблонами темы (D29: «добор из рецепта»).
    if (tasks.length < DRILL_TASKS_MAX) {
      const recipe = parseDrillRecipe(topic.drillRecipeJson);
      // Перемешиваем **индексы**, а не элементы: `templateIndex` — адрес задания
      // в рецепте, по нему `POST /attempt` находит эталон для проверки.
      for (const index of shuffle(recipe.map((_, position) => position))) {
        if (tasks.length >= DRILL_TASKS_MAX) break;
        const item = recipe[index];
        if (!item || seen.has(normalizeExcerpt(item.excerpt))) continue;
        tasks.push({
          eventId: null,
          templateIndex: index,
          excerpt: item.excerpt,
          source: 'template',
        });
      }
    }

    return { topic: { code: topic.code, labelRu: topic.labelRu }, tasks };
  }

  // ---------------------------------------------------------------------------
  // Попытка
  // ---------------------------------------------------------------------------

  /**
   * `POST /api/drills/attempt` — проверить ответы, записать ошибки и отметку дня.
   *
   * Порядок важен: сначала идемпотентность (та же попытка → тот же ответ),
   * потом проверка, запись попытки (уникальный ключ), события о несделанных
   * заданиях и только затем правило «закрыто».
   */
  async attempt(dto: AttemptDrillDto): Promise<DrillAttemptResult> {
    const topic = await this.requireTopic(dto.topic);
    const startedAt = String(dto.startedAt ?? '').trim();

    const existing = await this.attempts.findOne({
      where: { topicCode: topic.code, startedAt },
    });
    if (existing) return this.replay(existing, topic);

    const resolved = await this.resolveTasks(topic, dto.answers);
    const results: DrillTaskResult[] = resolved.map(({ task, answer }) => ({
      eventId: task.eventId,
      templateIndex: task.templateIndex,
      excerpt: task.excerpt,
      correct: isAnswerCorrect(answer, task.correction, task.accept),
      expected: task.correction,
      yourAnswer: answer,
    }));

    const total = results.length;
    const correct = results.filter((item) => item.correct).length;
    const score = total > 0 ? Math.round((correct / total) * 100) / 100 : 0;
    const success = total > 0 && score >= DRILL_SUCCESS_RATE;

    let attempt: DrillAttemptEntity;
    try {
      attempt = await this.attempts.save(
        this.attempts.create({
          topicCode: topic.code,
          startedAt,
          score,
          correct,
          total,
          success,
          closed: false,
          resultsJson: JSON.stringify(results),
        }),
      );
    } catch (e) {
      // Гонка двух одинаковых запросов: уникальный ключ уже занят — отдаём
      // записанную попытку, а не второй комплект событий.
      const row = await this.attempts.findOne({
        where: { topicCode: topic.code, startedAt },
      });
      if (row) return this.replay(row, topic);
      throw e;
    }

    await this.writeMistakes(attempt.id, topic.code, results, resolved);

    // «Закрыто» — правило ядра: успешная отработка и ни одного события после неё.
    const closedTopics = await this.progress.closedTopics();
    const closed = closedTopics.has(topic.code);
    if (closed) await this.attempts.update(attempt.id, { closed: true });

    await this.settings.markDrillDone(topic.code);

    this.logger.log(
      `Отработка темы ${topic.code}: total=${total} correct=${correct} success=${success ? 'yes' : 'no'} closed=${closed ? 'yes' : 'no'}`,
    );

    return {
      topic: { code: topic.code, labelRu: topic.labelRu },
      results,
      score,
      correct,
      total,
      percent: Math.round(score * 100),
      success,
      closed,
    };
  }

  /** `GET /api/drills/today` — карточка «Отработать 5 минут» для «Сегодня». */
  async today(): Promise<TodayDrill> {
    const date = todayDate();
    const [focus, drills] = await Promise.all([this.progress.focus(), this.settings.getDrills()]);

    const topic = focus[0] ?? null;
    const lastDrillDate = topic ? (drills.last[topic.code] ?? null) : null;

    return {
      topic: topic ? { code: topic.code, labelRu: topic.labelRu } : null,
      drilledToday: lastDrillDate === date,
      date,
      lastDrillDate,
    };
  }

  // ---------------------------------------------------------------------------
  // Внутреннее
  // ---------------------------------------------------------------------------

  /** Тема отработки: только из активного справочника (404 — иначе). */
  private async requireTopic(code: string): Promise<ErrorTopicEntity> {
    const topic = await this.topics.findOne({ where: { code: String(code ?? '').trim() } });
    if (!topic || !topic.active) {
      throw new NotFoundException(`Тема «${code}» не найдена`);
    }
    return topic;
  }

  /**
   * Сопоставить ответы заданиям: реальное событие (id + тема) или шаблон
   * рецепта (индекс). Неизвестное задание — 400: попытка не должна «съесть»
   * ответ в пустоту.
   */
  private async resolveTasks(
    topic: ErrorTopicEntity,
    answers: DrillAnswerDto[],
  ): Promise<Array<{ task: ResolvedTask; answer: string }>> {
    const eventIds = answers
      .map((item) => item.eventId)
      .filter((id): id is number => Number.isInteger(id) && (id ?? 0) > 0);

    const events =
      eventIds.length > 0
        ? await this.events.find({ where: eventIds.map((id) => ({ id })) })
        : [];
    const byId = new Map(events.map((event) => [event.id, event]));

    const recipe = parseDrillRecipe(topic.drillRecipeJson);

    return answers.map((item) => {
      const answer = String(item.answer ?? '');

      if (item.eventId) {
        const event = byId.get(Number(item.eventId));
        if (!event || event.topicCode !== topic.code) {
          throw new BadRequestException(`Задание ${item.eventId} не относится к теме`);
        }
        return {
          task: {
            eventId: event.id,
            templateIndex: null,
            excerpt: event.excerpt,
            correction: event.correction,
            accept: [],
          },
          answer,
        };
      }

      const index = Number(item.templateIndex);
      const template = Number.isInteger(index) ? recipe[index] : undefined;
      if (!template) {
        throw new BadRequestException(`Шаблонное задание ${item.templateIndex} не найдено`);
      }

      return {
        task: {
          eventId: null,
          templateIndex: index,
          excerpt: template.excerpt,
          correction: template.correction,
          accept: template.accept ?? [],
        },
        answer,
      };
    });
  }

  /**
   * Записать события о неверных ответах: `source = 'drill'`, `confidence = 1`.
   *
   * Уверенность максимальная: это не догадка модели, а проверенный факт — ученик
   * здесь и сейчас не исправил свою ошибку. Дубли по уникальному ключу
   * игнорируются (повторная отправка не задваивает).
   */
  private async writeMistakes(
    attemptId: number,
    topicCode: string,
    results: DrillTaskResult[],
    resolved: Array<{ task: ResolvedTask; answer: string }>,
  ): Promise<void> {
    const mistakes = results
      .map((result, index) => ({ result, task: resolved[index]?.task }))
      .filter(({ result, task }) => !result.correct && Boolean(task));

    if (mistakes.length === 0) return;

    try {
      await this.events
        .createQueryBuilder()
        .insert()
        .into(ErrorEventEntity)
        .values(
          mistakes.map(({ task }) => ({
            topicCode,
            excerpt: String(task!.excerpt).slice(0, 200),
            correction: String(task!.correction).slice(0, 200),
            confidence: 1,
            source: 'drill',
            sourceId: attemptId,
            excerptHash: excerptHash(normalizeExcerpt(task!.excerpt)),
          })),
        )
        .orIgnore()
        .execute();
    } catch (e) {
      // Ошибка журнала не должна обнулять результат отработки: ученик ответил,
      // счёт посчитан, экран покажет разбор. В лог — только код темы и счёт.
      this.logger.warn(
        `Отработка ${topicCode}: события не записаны (${e instanceof Error ? e.message : e})`,
      );
    }
  }

  /** Повторная отправка той же попытки: отдаём записанный ответ. */
  private async replay(
    attempt: DrillAttemptEntity,
    topic: ErrorTopicEntity,
  ): Promise<DrillAttemptResult> {
    let results: DrillTaskResult[] = [];
    try {
      const parsed = JSON.parse(attempt.resultsJson);
      if (Array.isArray(parsed)) results = parsed as DrillTaskResult[];
    } catch {
      results = [];
    }

    const total = Number(attempt.total ?? results.length);
    const correct = Number(attempt.correct ?? 0);
    const score = Number(attempt.score ?? 0);

    // Отметку дня восстанавливаем и при повторе: клиент мог оборваться до неё.
    await this.settings.markDrillDone(topic.code);

    return {
      topic: { code: topic.code, labelRu: topic.labelRu },
      results,
      score,
      correct,
      total,
      percent: Math.round(score * 100),
      success: Boolean(attempt.success),
      closed: Boolean(attempt.closed),
    };
  }
}
