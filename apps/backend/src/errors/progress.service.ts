import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProfileService, type LevelHistoryEntry } from '../profile/profile.service';
import { ErrorEventEntity } from './entities/error-event.entity';
import { ProgressSnapshotEntity } from './entities/progress-snapshot.entity';
import { ErrorTopicsService } from './error-topics.service';
import { CONFIDENCE_THRESHOLD } from './distill.prompt';
import { LevelService, type SkillScores } from './level.service';
import {
  PROGRESS_ERRORS_DEFAULT_LIMIT,
  type ListErrorsQueryDto,
} from './dto/progress.dto';

/** Окно статистики: 30 дней со взвешенным затуханием. */
export const WINDOW_DAYS = 30;

/** Период полураспада веса события: старое событие «весит» вдвое меньше. */
export const HALF_LIFE_DAYS = 30;

/** Сколько тем максимум в фокусе одновременно (D29: не больше двух). */
export const FOCUS_MAX = 2;

/** Порог «это уже проблема»: меньше трёх уверенных событий за окно — не фокус. */
export const FOCUS_MIN_EVENTS = 3;

/** Насколько должна измениться частота, чтобы тренд считался ростом/спадом. */
const TREND_EPSILON = 0.5;

/** Сколько недель в истории отдаём. */
const WEEKLY_POINTS = 8;

/** Сколько тем пишем в недельный снапшот. */
const SNAPSHOT_TOPICS = 5;

/** Один срез «тема → статистика» за окно. */
interface TopicStats {
  code: string;
  labelRu: string;
  weight: number;
  /** Число событий за окно (все, включая неуверенные). */
  events: number;
  /** Из них уверенных (`confidence >= 0.6`) — они идут в фокус и в оценку уровня. */
  confidentEvents: number;
  /** Взвешенная частота уверенных событий (с затуханием), событий. */
  confidentWeighted: number;
  /** Взвешенная частота всех событий (с затуханием), событий. */
  weighted: number;
  lastSeen: string | null;
}

/** Тема в фокусе — правило, а не LLM (D29). */
export interface FocusTopic {
  code: string;
  labelRu: string;
  /** Частота: уверенных событий на 100 слов письма за окно (с затуханием). */
  per100Words: number;
  /** Тренд частоты на 100 слов: `up` (хуже), `down` (лучше), `flat`. */
  trend: 'up' | 'down' | 'flat';
  /** Число уверенных событий за окно. */
  events: number;
  /** Когда тема встречалась в последний раз (ISO, UTC). */
  lastSeen: string | null;
}

/** Точка недельного графика. */
export interface WeeklyPoint {
  /** Понедельник недели, `YYYY-MM-DD`. */
  periodStart: string;
  /** Ошибок на 100 слов письма за эту неделю. */
  per100Words: number;
  /** Насколько изменилось к предыдущей неделе (может быть отрицательной). */
  delta: number;
}

/** Уровень в ответе прогресса: общая ступень и три навыка (0..100). */
export interface ProgressLevel extends SkillScores {
  /** Ступень CEFR (`A1`..`C2`) или `null`, если ещё не определена. */
  overall: string | null;
  /** История уровней — только дописывается сервисом (D29). */
  history: LevelHistoryEntry[];
}

/** Итоги за окно. */
export interface ProgressTotals {
  /** Событий ошибок за окно. */
  events: number;
  /** Разобранных источников (сообщений/оценок/сочинений) за окно. */
  sessions: number;
  /** Слов письма за окно — знаменатель нормировки. */
  words: number;
}

/** Ответ `GET /api/progress`. */
export interface ProgressOverview {
  level: ProgressLevel;
  focus: FocusTopic[];
  weekly: WeeklyPoint[];
  totals: ProgressTotals;
  /** Окно статистики в днях (для подписи на экране). */
  windowDays: number;
}

/** Событие ошибки в `GET /api/progress/errors`. */
export interface ErrorEventItem {
  id: number;
  topic: string;
  topicLabelRu: string;
  excerpt: string;
  correction: string;
  confidence: number;
  source: string;
  sourceId: number;
  createdAt: string;
}

/** Ответ `GET /api/progress/errors`. */
export interface ErrorEventList {
  items: ErrorEventItem[];
  total: number;
  limit: number;
  offset: number;
}

/** Строка выборки «тема × день». */
interface TopicDayRow {
  topic: string;
  age_days: number | string;
  events: number | string;
  conf_sum: number | string;
  confident_events: number | string;
  confident_conf_sum: number | string;
  last_at: string | null;
}

/** Строка выборки тренда (7 дней против предыдущих 7). */
interface TrendRow {
  topic: string;
  cur: number | string;
  prev: number | string;
}

/** Строка недельного агрегата. */
interface WeekRow {
  period_start: string;
  events: number | string;
  words: number | string;
}

/** Коэффициент затухания: возраст в днях → вес (полураспад 30 дней). */
export function decayFactor(ageDays: number): number {
  return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
}

/** Округление «на 100 слов» до одного знака — чтобы график не дрожал. */
function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

/** Частота на 100 слов; без текста за окно — 0 (а не деление на ноль). */
function per100(weighted: number, words: number): number {
  if (!(words > 0)) return 0;
  return (weighted / words) * 100;
}

/** `YYYY-MM-DD` минус N дней (UTC — даты в SQL тоже UTC). */
function shiftDate(date: string, days: number): string {
  const [year, month, day] = String(date).split('-').map((part) => Number(part));
  const shifted = new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1) + days * 86_400_000);
  return shifted.toISOString().slice(0, 10);
}

/** Строка SQLite (`YYYY-MM-DD HH:MM:SS`, UTC) → ISO. */
function toIsoUtc(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();

  const text = String(value).trim();
  const parsed = new Date(/^\d{4}-\d{2}-\d{2} /.test(text) ? `${text.replace(' ', 'T')}Z` : text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * Прогресс и «темы в фокусе» (D29) — витрина, посчитанная из журнала.
 *
 * Принципы:
 *  - **считает SQL, а не память**: группировка по теме и дню идёт в SQLite (как
 *    `app_opens`), в JS применяется только коэффициент затухания (30 строк на
 *    тему) — так витрина не зависит от сборки SQLite с `pow()`;
 *  - **затухание**: вес события `confidence * 0.5^(возраст_дней/30)` — свежая
 *    ошибка говорит о текущем уровне больше, чем ошибка месячной давности;
 *  - **нормировка на 100 слов письма**: знаменатель — сумма `distill_jobs.word_count`
 *    за окно, поэтому «вдвое больше текста с тем же числом ошибок» = вдвое
 *    меньшая частота;
 *  - **порог и шум**: в фокус попадают темы с ≥3 уверенными событиями
 *    (`confidence >= 0.6`) и неотрицательным трендом; `confidence < 0.6`
 *    сохраняется в журнале, но картину не портит;
 *  - **недельные срезы** (`progress_snapshots`) только дописываются: история
 *    прогресса не перезаписывается.
 */
@Injectable()
export class ProgressService {
  private readonly logger = new Logger(ProgressService.name);

  constructor(
    @InjectRepository(ErrorEventEntity)
    private readonly events: Repository<ErrorEventEntity>,
    @InjectRepository(ProgressSnapshotEntity)
    private readonly snapshots: Repository<ProgressSnapshotEntity>,
    private readonly topics: ErrorTopicsService,
    private readonly levels: LevelService,
    private readonly profile: ProfileService,
  ) {}

  /** `GET /api/progress` — уровень, фокус, недели и итоги одним ответом. */
  async overview(): Promise<ProgressOverview> {
    const [stats, words, trend, weekly] = await Promise.all([
      this.topicStats(),
      this.windowWords(),
      this.trendStats(),
      this.weeklyStats(),
    ]);

    const level = await this.buildLevel(stats, words);
    const focus = this.pickFocus(stats, trend, words.words);
    const totals: ProgressTotals = {
      events: stats.reduce((sum, item) => sum + item.events, 0),
      sessions: words.sources,
      words: words.words,
    };

    await this.ensureSnapshot(level, stats);

    return { level, focus, weekly, totals, windowDays: WINDOW_DAYS };
  }

  /** `GET /api/progress/focus` — то же подмножество, что в `overview().focus`. */
  async focus(): Promise<FocusTopic[]> {
    const [stats, trend, words] = await Promise.all([
      this.topicStats(),
      this.trendStats(),
      this.windowWords(),
    ]);
    return this.pickFocus(stats, trend, words.words);
  }

  /** `GET /api/progress/errors` — журнал ошибок с примерами. */
  async errors(query: ListErrorsQueryDto): Promise<ErrorEventList> {
    const limit = query.limit ?? PROGRESS_ERRORS_DEFAULT_LIMIT;
    const offset = query.offset ?? 0;
    const topic = String(query.topic ?? '').trim();

    const where = topic ? `WHERE "topic_code" = ?` : '';
    const params = topic ? [topic] : [];

    const [rows, totalRows] = await Promise.all([
      this.events.query(
        `
          SELECT "id", "topic_code", "excerpt", "correction", "confidence", "source", "source_id", "created_at"
          FROM "error_events"
          ${where}
          ORDER BY "created_at" DESC, "id" DESC
          LIMIT ? OFFSET ?
        `,
        [...params, limit, offset],
      ),
      this.events.query(`SELECT COUNT(*) AS total FROM "error_events" ${where}`, params),
    ]);

    const labels = await this.topics.labels();

    return {
      items: (rows as any[]).map((row) => ({
        id: Number(row.id),
        topic: String(row.topic_code),
        topicLabelRu: labels.get(String(row.topic_code)) ?? String(row.topic_code),
        excerpt: String(row.excerpt ?? ''),
        correction: String(row.correction ?? ''),
        confidence: Number(row.confidence ?? 0),
        source: String(row.source ?? ''),
        sourceId: Number(row.source_id ?? 0),
        createdAt: toIsoUtc(row.created_at) ?? new Date(0).toISOString(),
      })),
      total: Number((totalRows as any[])[0]?.total ?? 0),
      limit,
      offset,
    };
  }

  /** `GET /api/progress/topics` — справочник с русскими подписями. */
  async topicList() {
    return this.topics.list();
  }

  // ---------------------------------------------------------------------------
  // Агрегаты
  // ---------------------------------------------------------------------------

  /**
   * Статистика по темам за окно: SQL группирует «тема × день», JS домножает на
   * коэффициент затухания. Больше 30 корзин на тему не бывает — окно 30 дней.
   */
  private async topicStats(): Promise<TopicStats[]> {
    const rows: TopicDayRow[] = await this.events.query(
      `
        SELECT
          "topic_code" AS topic,
          CAST(julianday('now') - julianday(date("created_at")) AS INTEGER) AS age_days,
          COUNT(*) AS events,
          SUM("confidence") AS conf_sum,
          SUM(CASE WHEN "confidence" >= ? THEN 1 ELSE 0 END) AS confident_events,
          SUM(CASE WHEN "confidence" >= ? THEN "confidence" ELSE 0 END) AS confident_conf_sum,
          MAX("created_at") AS last_at
        FROM "error_events"
        WHERE "created_at" >= datetime('now', ?)
        GROUP BY "topic_code", age_days
      `,
      [CONFIDENCE_THRESHOLD, CONFIDENCE_THRESHOLD, `-${WINDOW_DAYS} days`],
    );

    const [weights, labels] = await Promise.all([this.topics.weights(), this.topics.labels()]);
    const byTopic = new Map<string, TopicStats>();

    for (const row of rows) {
      const code = String(row.topic ?? '');
      if (!code) continue;

      const ageDays = Math.max(0, Number(row.age_days ?? 0));
      const factor = decayFactor(ageDays);

      const item = byTopic.get(code) ?? {
        code,
        labelRu: labels.get(code) ?? code,
        weight: weights.get(code) ?? 1,
        events: 0,
        confidentEvents: 0,
        confidentWeighted: 0,
        weighted: 0,
        lastSeen: null,
      };

      item.events += Number(row.events ?? 0);
      item.confidentEvents += Number(row.confident_events ?? 0);
      item.weighted += Number(row.conf_sum ?? 0) * factor;
      item.confidentWeighted += Number(row.confident_conf_sum ?? 0) * factor;

      const lastAt = toIsoUtc(row.last_at);
      if (lastAt && (!item.lastSeen || lastAt > item.lastSeen)) item.lastSeen = lastAt;

      byTopic.set(code, item);
    }

    return [...byTopic.values()].sort((a, b) => b.confidentWeighted - a.confidentWeighted);
  }

  /** Знаменатель нормировки: слова письма и число разобранных источников за окно. */
  private async windowWords(): Promise<{ words: number; sources: number }> {
    const rows: Array<{ words: number | string; sources: number | string }> = await this.events.query(
      `
        SELECT COALESCE(SUM("word_count"), 0) AS words, COUNT(*) AS sources
        FROM "distill_jobs"
        WHERE "created_at" >= datetime('now', ?)
      `,
      [`-${WINDOW_DAYS} days`],
    );

    const row = rows[0] ?? { words: 0, sources: 0 };
    return { words: Number(row.words ?? 0), sources: Number(row.sources ?? 0) };
  }

  /**
   * Тренд по темам: частота на 100 слов за последние 7 дней против предыдущих 7.
   *
   * Сравниваем именно частоту, а не число событий: иначе «написал больше текста»
   * выглядело бы как «стало хуже».
   */
  private async trendStats(): Promise<Map<string, 'up' | 'down' | 'flat'>> {
    const [topicRows, wordRows] = await Promise.all([
      this.events.query(
        `
          SELECT
            "topic_code" AS topic,
            SUM(CASE WHEN "created_at" >= datetime('now', '-7 days')
              THEN CASE WHEN "confidence" >= ? THEN "confidence" ELSE 0 END ELSE 0 END) AS cur,
            SUM(CASE WHEN "created_at" >= datetime('now', '-14 days') AND "created_at" < datetime('now', '-7 days')
              THEN CASE WHEN "confidence" >= ? THEN "confidence" ELSE 0 END ELSE 0 END) AS prev
          FROM "error_events"
          WHERE "created_at" >= datetime('now', '-14 days')
          GROUP BY "topic_code"
        `,
        [CONFIDENCE_THRESHOLD, CONFIDENCE_THRESHOLD],
      ) as Promise<TrendRow[]>,
      this.events.query(
        `
          SELECT
            COALESCE(SUM(CASE WHEN "created_at" >= datetime('now', '-7 days') THEN "word_count" ELSE 0 END), 0) AS cur,
            COALESCE(SUM(CASE WHEN "created_at" < datetime('now', '-7 days') THEN "word_count" ELSE 0 END), 0) AS prev
          FROM "distill_jobs"
          WHERE "created_at" >= datetime('now', '-14 days')
        `,
      ) as Promise<Array<{ cur: number | string; prev: number | string }>>,
    ]);

    const wordsCur = Number(wordRows[0]?.cur ?? 0);
    const wordsPrev = Number(wordRows[0]?.prev ?? 0);

    const trend = new Map<string, 'up' | 'down' | 'flat'>();
    for (const row of topicRows) {
      const code = String(row.topic ?? '');
      if (!code) continue;

      const current = per100(Number(row.cur ?? 0), wordsCur);
      const previous = per100(Number(row.prev ?? 0), wordsPrev);
      const diff = current - previous;

      trend.set(code, diff > TREND_EPSILON ? 'up' : diff < -TREND_EPSILON ? 'down' : 'flat');
    }

    return trend;
  }

  /** Недельные срезы за последние 8 недель: частота и дельта к прошлой неделе. */
  private async weeklyStats(): Promise<WeeklyPoint[]> {
    const from = `-${WEEKLY_POINTS * 7} days`;

    const eventRows: Array<{ period_start: string; conf_sum: number | string }> =
      await this.events.query(
        `
          SELECT date("created_at", 'weekday 0', '-6 days') AS period_start,
                 COALESCE(SUM("confidence"), 0) AS conf_sum
          FROM "error_events"
          WHERE "created_at" >= datetime('now', ?)
          GROUP BY period_start
        `,
        [from],
      );

    const wordRows: WeekRow[] = await this.events.query(
      `
        SELECT date("created_at", 'weekday 0', '-6 days') AS period_start,
               COALESCE(SUM("word_count"), 0) AS words
        FROM "distill_jobs"
        WHERE "created_at" >= datetime('now', ?)
        GROUP BY period_start
      `,
      [from],
    );

    const currentWeekRows: Array<{ ws: string }> = await this.events.query(
      `SELECT date('now', 'weekday 0', '-6 days') AS ws`,
    );

    const eventsByWeek = new Map(
      eventRows.map((row) => [String(row.period_start), Number(row.conf_sum ?? 0)]),
    );
    const wordsByWeek = new Map(
      wordRows.map((row) => [String(row.period_start), Number(row.words ?? 0)]),
    );

    const currentWeek = String(currentWeekRows[0]?.ws ?? '');

    const points: WeeklyPoint[] = [];
    let previousPer100 = 0;

    for (let i = WEEKLY_POINTS - 1; i >= 0; i -= 1) {
      const periodStart = currentWeek ? shiftDate(currentWeek, -7 * i) : '';
      const weighted = eventsByWeek.get(periodStart) ?? 0;
      const words = wordsByWeek.get(periodStart) ?? 0;
      const value = round1(per100(weighted, words));

      points.push({
        periodStart,
        per100Words: value,
        delta: round1(value - previousPer100),
      });
      previousPer100 = value;
    }

    return points;
  }

  // ---------------------------------------------------------------------------
  // Фокус, уровень, снапшоты
  // ---------------------------------------------------------------------------

  /**
   * «Темы в фокусе» — правило, а не LLM: топ-2 по взвешенной частоте при ≥3
   * уверенных событиях за окно и неотрицательном тренде. При равенстве частот
   * выше тема с большим весом (артикли важнее пунктуации).
   */
  private pickFocus(
    stats: TopicStats[],
    trend: Map<string, 'up' | 'down' | 'flat'>,
    words: number,
  ): FocusTopic[] {
    return stats
      .filter((item) => item.confidentEvents >= FOCUS_MIN_EVENTS)
      .filter((item) => trend.get(item.code) !== 'down')
      .map((item) => ({
        item,
        rate: item.confidentWeighted,
        trend: trend.get(item.code) ?? 'flat',
      }))
      .sort((a, b) => b.rate - a.rate || b.item.weight - a.item.weight)
      .slice(0, FOCUS_MAX)
      .map(({ item, rate, trend: value }) => ({
        code: item.code,
        labelRu: item.labelRu,
        per100Words: round1(per100(rate, words)),
        trend: value,
        events: item.confidentEvents,
        lastSeen: item.lastSeen,
      }));
  }

  /** Уровень и три навыка: база от ступени минус плотность ошибок за окно. */
  private async buildLevel(
    stats: TopicStats[],
    words: { words: number },
  ): Promise<ProgressLevel> {
    const profile = await this.profile.get();

    const weighted = stats.reduce((sum, item) => sum + item.confidentWeighted * item.weight, 0);
    const lexical = stats
      .filter((item) => LevelService.isLexicalTopic(item.code))
      .reduce((sum, item) => sum + item.confidentWeighted, 0);
    const all = stats.reduce((sum, item) => sum + item.weighted, 0);

    const scores = this.levels.skillScores({
      level: profile.level,
      weightedPer100: per100(weighted, words.words),
      allPer100: per100(all, words.words),
      lexicalPer100: per100(lexical, words.words),
    });

    return {
      overall: profile.level ?? null,
      ...scores,
      history: profile.levelHistory,
    };
  }

  /**
   * Недельный снапшот: дописываем срез текущей недели, если его ещё нет.
   *
   * История не перезаписывается (`period_start` уникален, вставка `orIgnore`):
   * даже если расчёт изменится, прошлые срезы останутся как были — это график
   * «как было тогда», а не «как посчитали бы сейчас».
   */
  private async ensureSnapshot(level: ProgressLevel, stats: TopicStats[]): Promise<void> {
    try {
      const rows: Array<{ ws: string }> = await this.events.query(
        `SELECT date('now', 'weekday 0', '-6 days') AS ws`,
      );
      const periodStart = String(rows[0]?.ws ?? '');
      if (!periodStart) return;

      const latest = await this.snapshots.find({
        order: { periodStart: 'DESC' },
        take: 1,
      });
      if (latest[0]?.periodStart === periodStart) return;

      const levelJson = JSON.stringify({
        grammar: level.grammar,
        vocabulary: level.vocabulary,
        writing: level.writing,
      });
      const errorsJson = JSON.stringify(
        stats.slice(0, SNAPSHOT_TOPICS).map((item) => ({
          code: item.code,
          events: item.confidentEvents,
          confidenceAvg: item.confidentEvents > 0
            ? round1(item.confidentWeighted / item.confidentEvents)
            : 0,
        })),
      );

      await this.snapshots
        .createQueryBuilder()
        .insert()
        .into(ProgressSnapshotEntity)
        .values({ periodStart, levelJson, errorsJson })
        .orIgnore()
        .execute();
    } catch (e) {
      // Снапшот — производная: его отсутствие не должно ломать экран прогресса.
      this.logger.warn(
        `Прогресс: недельный срез не записан (${e instanceof Error ? e.message : e})`,
      );
    }
  }
}
