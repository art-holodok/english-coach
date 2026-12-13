import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { parseDbDate, toSqlDateTime } from '../database/datetime';
import { LexemeEntity } from '../lexemes/entities/lexeme.entity';
import { SettingsService } from '../settings/settings.service';
import { DistillService, excerptHash, normalizeExcerpt } from '../errors/distill.service';
import { ErrorTopicsService } from '../errors/error-topics.service';
import { fallbackModel } from '../llm/llm-catalog';
import { LlmService } from '../llm/llm.service';
import { CreateReviewDto, ReviewRating } from './dto/create-review.dto';
import { GradeProductionDto } from './dto/grade-production.dto';
import { CardEntity } from './entities/card.entity';
import { ReviewEntity } from './entities/review.entity';
import {
  PRODUCTION_MAX_TOKENS,
  buildProductionMessages,
  postProcessProduction,
  productionGradeView,
  productionResponseSchema,
  type ProductionGrade,
  type ProductionGradeView,
} from './production.prompt';
import {
  RATING_TO_GRADE,
  createScheduler,
  deserializeSrsCard,
  newSrsCard,
  reviewOptions,
  serializeSrsCard,
  stateName,
  type CardsScheduler,
  type ReviewOption,
} from './srs';

/** Направления карточек: одна лексема даёт обе (D20). */
export const CARD_DIRECTIONS = ['word_tr', 'tr_word'] as const;
export type CardDirection = (typeof CARD_DIRECTIONS)[number];

/** Колода по умолчанию (деки/теги — отдельная задача). */
const DEFAULT_DECK = 'default';

/** Сколько карточек максимум отдаём в очереди за раз. */
const QUEUE_LIMIT = 50;

/** Окно идемпотентности: повторная оценка той же карточки в нём не пишется. */
const REVIEW_DEDUP_WINDOW_MS = 5_000;

/**
 * Сколько живёт заготовка оценки смысла (карточка + ответ → готовый разбор).
 *
 * Экран продуктивного повторения сначала «проверяет» ответ
 * (`POST /api/reviews/production`), потом пишет итоговую оценку
 * (`POST /api/reviews`). Второй запрос должен записать **тот же** разбор в журнал
 * ошибок — иначе на каждый ответ уходило бы два вызова модели, а дневная квота у
 * бесплатного провайдера одна на всё. Через час-два после ответа браться за него
 * уже нечего: кэш не вечен и не заменяет дневной лимит `productionPerDay`.
 */
const PRODUCTION_GRADE_TTL_MS = 2 * 60 * 60 * 1000;

/** Сколько заготовок держим в памяти одновременно (защита от роста без границ). */
const PRODUCTION_GRADE_CACHE_MAX = 200;

/** Сколько лексем за один проход бэкфилла (пачками, не всё в память). */
const BACKFILL_BATCH = 200;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Лексема в объёме, который нужен карточкам. */
export interface LexemeRef {
  id: number;
  translation: string | null;
  createdAt: Date;
}

/** Слово на обороте карточки. */
export interface QueueLexeme {
  text: string;
  translation: string;
  context: string;
}

/** Карточка в очереди повторения. */
export interface QueueCard {
  id: number;
  direction: CardDirection;
  /** Состояние FSRS словами (`new` — ещё ни разу не повторяли). */
  state: string;
  lexeme: QueueLexeme;
  /**
   * Четыре варианта перевода для режима выбора ответа (правильный + 3
   * дистрактора, перемешаны). `null` — дистракторов не хватило: карточка
   * показывается только в режиме самооценки.
   */
  choices: string[] | null;
  /** Интервалы FSRS для кнопок `Again / Hard / Good / Easy`. */
  options: ReviewOption[];
}

/** Счётчики дня (общие для очереди и ответа на карточку). */
export interface DayCounters {
  /** Сколько карточек ждёт повторения сейчас (`dueAt <= now`). */
  due: number;
  /** Сколько новых карточек всего (не ограничено дневным лимитом). */
  newTotal: number;
  /** Сколько новых ещё можно взять сегодня. */
  newRemaining: number;
  /** Сколько оценок сделано сегодня. */
  done: number;
  /** Дневной лимит новых карточек (из настроек). */
  newPerDay: number;
  /** Дневной лимит продуктивных карточек (из настроек, `0` — выключено). */
  productionPerDay: number;
  /** Сколько продуктивных карточек ещё можно оценить сегодня. */
  productionRemaining: number;
}

/** Ответ `GET /api/cards/queue`. */
export interface CardsQueue extends DayCounters {
  /** Ближайшее будущее повторение (ISO) — для пустого экрана. */
  nextDueAt: string | null;
  cards: QueueCard[];
}

/** Ответ `POST /api/reviews`. */
export interface ReviewResult {
  card: {
    id: number;
    direction: CardDirection;
    state: string;
    dueAt: string | null;
  };
  review: {
    id: number;
    rating: ReviewRating;
    mode: string;
    reviewedAt: string;
    elapsedDays: number;
    /** Что предложила модель в продуктивном режиме (`null` — не участвовала). */
    llmRating: ReviewRating | null;
  };
  /** `true` — оценка уже была записана в этом окне (двойной клик), FSRS не применялся. */
  duplicate: boolean;
  counters: DayCounters;
}

/** Строка выборки очереди: карточка + поля лексемы. */
interface QueueRow {
  id: number;
  direction: CardDirection;
  state: string;
  created_at: string;
  srs_json: string | null;
  text: string;
  translation: string | null;
  context: string;
}

/**
 * Карточки повторения и оценки FSRS.
 *
 * Что делает сервис:
 *  - держит две производные карточки на каждую лексему с переводом
 *    (`ensureForLexeme`, идемпотентно) и добивает пропущенные при старте
 *    модуля (`onModuleInit` → `backfill`) — так слова, добавленные чтением до
 *    появления карточек, тоже начинают повторяться, без ручных действий;
 *  - собирает очередь на день: сначала просроченные, потом новые в пределах
 *    дневного лимита `settings.cards.newPerDay`;
 *  - применяет оценку: `ts-fsrs` пересчитывает состояние, оно пишется в
 *    `cards.srs_json` + `due_at` + `state`, а сама оценка — строкой в `reviews`;
 *  - оценивает продуктивный ответ (`gradeProduction`, D26): модель смотрит на
 *    смысл и предлагает оценку, ошибки письма уходят в `error_events`, а FSRS
 *    двигает только итоговая оценка владельца (`createReview`).
 *
 * Все даты в API — UTC ISO. В БД колонки `datetime` TypeORM пишет в локальной
 * зоне сервера (как и все остальные таблицы проекта), поэтому «сегодня» в
 * агрегатах сравнивается с `date('now','localtime')` — обе стороны в одной зоне.
 */
@Injectable()
export class CardsService implements OnModuleInit {
  private readonly logger = new Logger(CardsService.name);

  /** Планировщик создаётся один раз на процесс (состояние живёт в БД). */
  private readonly schedulerPromise: Promise<CardsScheduler> = createScheduler();

  /**
   * Заготовки оценок смысла: `cardId:sha1(нормализованный ответ)` → разбор модели.
   *
   * Нужны, чтобы «проверить» и «поставить оценку» — два раздельных запроса
   * экрана — обошлись одним вызовом модели (см. `PRODUCTION_GRADE_TTL_MS`).
   * Это оптимизация, а не источник правды: промах кэша просто оценивает заново.
   */
  private readonly grades = new Map<string, { at: number; grade: ProductionGrade }>();

  constructor(
    @InjectRepository(CardEntity)
    private readonly cardsRepo: Repository<CardEntity>,
    @InjectRepository(ReviewEntity)
    private readonly reviewsRepo: Repository<ReviewEntity>,
    @InjectRepository(LexemeEntity)
    private readonly lexemesRepo: Repository<LexemeEntity>,
    private readonly settingsService: SettingsService,
    private readonly distill: DistillService,
    private readonly llm: LlmService,
    private readonly topics: ErrorTopicsService,
  ) {}

  /**
   * При старте добиваем карточки для лексем, добавленных до появления карточек.
   * Идемпотентно: существующие пары «лексема + направление» не трогаются.
   */
  async onModuleInit(): Promise<void> {
    try {
      const created = await this.backfill();
      if (created > 0) {
        this.logger.log(`Бэкфилл карточек: создано ${created} для слов без карточек`);
      }
    } catch (e) {
      // Карточки — производные данные: их отсутствие не должно валить старт API.
      this.logger.warn(
        `Не удалось добить карточки при старте: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  // ───────────────────────── создание карточек ─────────────────────────

  /**
   * Гарантирует две карточки для лексемы (если есть перевод).
   *
   * Идемпотентно: вызывается и при создании слова, и после появления перевода,
   * и из бэкфилла. Возвращает, сколько карточек реально появилось.
   */
  async ensureForLexeme(lexeme: LexemeRef): Promise<number> {
    return this.ensureCards([lexeme]);
  }

  /**
   * Бэкфилл: всем неудалённым лексемам с переводом — карточки.
   *
   * Пачками по `BACKFILL_BATCH`: в память не тянем весь словарь, а повторяем,
   * пока есть слова без карточек (защита от бесконечного цикла — 100 проходов).
   */
  async backfill(): Promise<number> {
    let total = 0;

    for (let pass = 0; pass < 100; pass += 1) {
      const rows: Array<{ id: number; translation: string | null; created_at: string }> =
        await this.lexemesRepo.query(
          `
            SELECT l.id, l.translation, l.created_at
            FROM "lexemes" l
            WHERE l.deleted_at IS NULL
              AND l.translation IS NOT NULL
              AND trim(l.translation) <> ''
              AND NOT EXISTS (
                SELECT 1 FROM "cards" c
                WHERE c.lexeme_id = l.id AND c.deleted_at IS NULL
              )
            ORDER BY l.id
            LIMIT ?
          `,
          [BACKFILL_BATCH],
        );

      if (rows.length === 0) break;

      const created = await this.ensureCards(
        rows.map((row) => ({
          id: Number(row.id),
          translation: row.translation,
          createdAt: parseDbDate(row.created_at),
        })),
      );
      total += created;

      if (rows.length < BACKFILL_BATCH) break;
    }

    return total;
  }

  /** Создаёт отсутствующие карточки для пачки лексем (без перевода — пропуск). */
  private async ensureCards(lexemes: LexemeRef[]): Promise<number> {
    const withTranslation = lexemes.filter((lexeme) => Boolean(lexeme.translation?.trim()));
    if (withTranslation.length === 0) return 0;

    const existing = await this.cardsRepo.find({
      where: { lexemeId: In(withTranslation.map((lexeme) => lexeme.id)) },
      withDeleted: true,
      select: ['id', 'lexemeId', 'direction'],
    });
    const have = new Set(existing.map((card) => `${card.lexemeId}:${card.direction}`));

    const scheduler = await this.schedulerPromise;
    const rows: Partial<CardEntity>[] = [];

    for (const lexeme of withTranslation) {
      for (const direction of CARD_DIRECTIONS) {
        if (have.has(`${lexeme.id}:${direction}`)) continue;

        const createdAt = isUsableDate(lexeme.createdAt) ? lexeme.createdAt : new Date();
        const srs = newSrsCard(scheduler, createdAt);
        rows.push({
          lexemeId: lexeme.id,
          direction,
          deck: DEFAULT_DECK,
          srsJson: serializeSrsCard(srs),
          dueAt: srs.dueAt,
          state: 'new',
        });
      }
    }

    if (rows.length === 0) return 0;

    // orIgnore: гонка двух запросов на одно слово не должна падать на
    // уникальном индексе (lexeme_id + direction) — вторая попытка просто ничего
    // не вставляет.
    await this.cardsRepo
      .createQueryBuilder()
      .insert()
      .into(CardEntity)
      .values(rows as never[])
      .orIgnore()
      .execute();

    return rows.length;
  }

  // ───────────────────────── удаление вместе с лексемой ─────────────────────────

  /**
   * Мягко удаляет карточки лексемы — вслед за словом из словаря.
   *
   * Очередь и счётчики и так джойнят `lexemes.deleted_at IS NULL`, но карточки
   * удалённого слова не должны «всплывать» при восстановлении записи и не должны
   * расходиться со словарём в статистике.
   */
  async removeForLexeme(lexemeId: number): Promise<void> {
    await this.cardsRepo.softDelete({ lexemeId });
  }

  /** Возвращает карточки слова в работу (слово снова в словаре). */
  async restoreForLexeme(lexemeId: number): Promise<void> {
    await this.cardsRepo.restore({ lexemeId });
  }

  // ───────────────────────── очередь ─────────────────────────

  /**
   * Очередь повторения на сегодня.
   *
   * Порядок: сначала просроченные (`dueAt <= now`, по возрастанию `dueAt`),
   * затем новые (по `createdAt`) — но не больше `newPerDay` за календарный день
   * сервера. Всего не больше `QUEUE_LIMIT` карточек: экран показывает одну, а
   * очередь нужна только для «сколько ещё осталось».
   */
  async queue(): Promise<CardsQueue> {
    const now = new Date();
    const { newPerDay, productionPerDay } = await this.settingsService.getCards();
    const counters = await this.counters(now, newPerDay, productionPerDay);

    const dueCards = await this.cardsRepo
      .createQueryBuilder('c')
      .innerJoin(LexemeEntity, 'l', 'l.id = c.lexeme_id AND l.deleted_at IS NULL')
      .where('c.state <> :newState', { newState: 'new' })
      .andWhere('c.due_at IS NOT NULL')
      .andWhere('c.due_at <= :now', { now: toSqlDateTime(now) })
      .orderBy('c.due_at', 'ASC')
      .addOrderBy('c.id', 'ASC')
      .limit(QUEUE_LIMIT)
      .getMany();

    const spaceLeft = QUEUE_LIMIT - dueCards.length;
    const newLimit = Math.min(spaceLeft, counters.newRemaining);
    const newCards =
      newLimit > 0
        ? await this.cardsRepo
            .createQueryBuilder('c')
            .innerJoin(LexemeEntity, 'l', 'l.id = c.lexeme_id AND l.deleted_at IS NULL')
            .where('c.state = :newState', { newState: 'new' })
            .orderBy('c.created_at', 'ASC')
            .addOrderBy('c.id', 'ASC')
            .limit(newLimit)
            .getMany()
        : [];

    const cards = await this.buildQueueCards([...dueCards, ...newCards], now);

    return {
      ...counters,
      nextDueAt: await this.nextDueAt(),
      cards,
    };
  }

  /** Карточки очереди с лексемой, вариантами ответа и интервалами FSRS. */
  private async buildQueueCards(cards: CardEntity[], now: Date): Promise<QueueCard[]> {
    if (cards.length === 0) return [];

    const lexemeIds = [...new Set(cards.map((card) => card.lexemeId))];
    const lexemes = await this.lexemesRepo.find({ where: { id: In(lexemeIds) } });
    const lexemesById = new Map(lexemes.map((lexeme) => [lexeme.id, lexeme]));

    const scheduler = await this.schedulerPromise;
    const choicesCache = new Map<number, string[] | null>();
    const result: QueueCard[] = [];

    for (const card of cards) {
      const lexeme = lexemesById.get(card.lexemeId);
      if (!lexeme) continue; // лексему удалили между выборками — карточку пропускаем

      if (!choicesCache.has(lexeme.id)) {
        choicesCache.set(lexeme.id, await this.choicesFor(lexeme));
      }

      const srs = deserializeSrsCard(card.srsJson, card.createdAt, scheduler);
      result.push({
        id: card.id,
        direction: card.direction as CardDirection,
        state: card.state,
        lexeme: {
          text: lexeme.text,
          translation: lexeme.translation ?? '',
          context: lexeme.context,
        },
        choices: choicesCache.get(lexeme.id) ?? null,
        options: reviewOptions(scheduler, srs, now),
      });
    }

    return result;
  }

  /**
   * Четыре варианта перевода: правильный + 3 случайных перевода **других**
   * лексем (непустые, без дублей, не равные правильному). Меньше трёх
   * дистракторов — `null`: карточка остаётся только в режиме самооценки,
   * а не превращается в вопрос с двумя вариантами.
   */
  private async choicesFor(lexeme: LexemeEntity): Promise<string[] | null> {
    const correct = lexeme.translation?.trim();
    if (!correct) return null;

    const rows: Array<{ translation: string }> = await this.lexemesRepo.query(
      `
        SELECT DISTINCT translation
        FROM "lexemes"
        WHERE deleted_at IS NULL
          AND translation IS NOT NULL
          AND trim(translation) <> ''
          AND id <> ?
          AND trim(translation) <> ?
        ORDER BY RANDOM()
        LIMIT 3
      `,
      [lexeme.id, correct],
    );

    if (rows.length < 3) return null;

    return shuffle([correct, ...rows.map((row) => row.translation)]);
  }

  /** Ближайшее будущее повторение (минимальный `dueAt` среди не новых карточек). */
  private async nextDueAt(): Promise<string | null> {
    const rows: Array<{ next: string | null }> = await this.cardsRepo.query(`
      SELECT MIN(c.due_at) AS next
      FROM "cards" c
      INNER JOIN "lexemes" l ON l.id = c.lexeme_id
      WHERE c.deleted_at IS NULL
        AND l.deleted_at IS NULL
        AND c.state <> 'new'
        AND c.due_at IS NOT NULL
    `);

    const next = rows[0]?.next;
    if (!next) return null;

    const date = parseDbDate(next);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  /**
   * Счётчики дня — одним SQL-запросом (карточки в память не тянем).
   *
   * «Сегодня» — календарный день сервера: `date('now','localtime')`. Метки
   * `reviewed_at` пишет TypeORM в локальной зоне, поэтому у самой колонки
   * `'localtime'` не нужен — обе стороны уже в одной зоне.
   *
   * Продуктивные повторы (`mode = 'production'`) считаются тем же запросом: лимит
   * дня спрашивают и очередь, и запись оценки, а два похода в БД вместо одного
   * на каждый повтор не нужны.
   */
  private async counters(
    now: Date,
    newPerDay: number,
    productionPerDay: number,
  ): Promise<DayCounters> {
    const rows: Array<{
      due: number;
      newTotal: number;
      introducedToday: number;
      done: number;
      productionToday: number;
    }> = await this.cardsRepo.query(
      `
        SELECT
          (SELECT COUNT(*)
             FROM "cards" c
             INNER JOIN "lexemes" l ON l.id = c.lexeme_id
            WHERE c.deleted_at IS NULL
              AND l.deleted_at IS NULL
              AND c.state <> 'new'
              AND c.due_at IS NOT NULL
              AND c.due_at <= ?) AS due,
          (SELECT COUNT(*)
             FROM "cards" c
             INNER JOIN "lexemes" l ON l.id = c.lexeme_id
            WHERE c.deleted_at IS NULL
              AND l.deleted_at IS NULL
              AND c.state = 'new') AS newTotal,
          (SELECT COUNT(DISTINCT r.card_id)
             FROM "reviews" r
            WHERE date(r.reviewed_at) = date('now','localtime')
              AND NOT EXISTS (
                SELECT 1 FROM "reviews" r2
                 WHERE r2.card_id = r.card_id
                   AND date(r2.reviewed_at) < date('now','localtime')
              )) AS introducedToday,
          (SELECT COUNT(*)
             FROM "reviews" r
            WHERE date(r.reviewed_at) = date('now','localtime')) AS done,
          (SELECT COUNT(*)
             FROM "reviews" r
            WHERE r.mode = 'production'
              AND date(r.reviewed_at) = date('now','localtime')) AS productionToday
      `,
      [toSqlDateTime(now)],
    );

    const row = rows[0] ?? {
      due: 0,
      newTotal: 0,
      introducedToday: 0,
      done: 0,
      productionToday: 0,
    };
    const introducedToday = Number(row.introducedToday ?? 0);
    const productionToday = Number(row.productionToday ?? 0);

    return {
      due: Number(row.due ?? 0),
      newTotal: Number(row.newTotal ?? 0),
      newRemaining: Math.max(0, newPerDay - introducedToday),
      done: Number(row.done ?? 0),
      newPerDay,
      productionPerDay,
      productionRemaining: Math.max(0, productionPerDay - productionToday),
    };
  }

  // ─────────────────── продуктивное повторение (D26) ───────────────────

  /**
   * Оценка смысла: «дай определение слова своими словами».
   *
   * Ручка **только предлагает** оценку — в FSRS она ничего не пишет (D26: решение
   * за владельцем, он подтверждает или переоценивает себя в `createReview`).
   * Заодно возвращает готовый разбор: близость, обратную связь и найденные ошибки
   * (в журнал они попадут при записи оценки — у события должен быть `sourceId`).
   *
   * Лимит `settings.cards.productionPerDay` проверяется до вызова модели: каждый
   * ответ — это токены, а квота у бесплатной модели одна на всё.
   */
  async gradeProduction(dto: GradeProductionDto): Promise<ProductionGradeView> {
    const { productionPerDay } = await this.settingsService.getCards();
    const { card, lexeme } = await this.loadCardWithLexeme(dto.cardId);

    const answer = String(dto.answer ?? '').trim();
    if (!answer) {
      throw new BadRequestException({
        code: 'answer_empty',
        message: 'Напишите определение слова своими словами',
      });
    }

    if ((await this.productionRemaining(productionPerDay)) <= 0) {
      throw productionLimitError(productionPerDay);
    }

    return productionGradeView(await this.gradeAnswer(card, lexeme, answer));
  }

  // ───────────────────────── оценка ─────────────────────────

  /**
   * Применяет оценку к карточке.
   *
   * 1. Карточка и её лексема должны существовать (удалённая лексема — 404).
   * 2. Идемпотентность: оценка той же карточки в пределах 5 секунд не пишется
   *    второй раз — двойной клик по кнопке не должен «съесть» два повторения.
   * 3. В продуктивном режиме проверяется дневной лимит (`429 production_limit`) —
   *    иначе его обходили бы прямым вызовом этой ручки.
   * 4. FSRS пересчитывает состояние; `srsJson` + `dueAt` + `state` обновляются,
   *    оценка пишется в `reviews` с `elapsedDays` (от предыдущей оценки или от
   *    создания карточки) и с предложением модели в `llmRating`.
   * 5. Возвращаются состояние карточки и счётчики дня.
   */
  async createReview(dto: CreateReviewDto): Promise<ReviewResult> {
    const now = new Date();
    const { newPerDay, productionPerDay } = await this.settingsService.getCards();
    const { card, lexeme } = await this.loadCardWithLexeme(dto.cardId);

    // Идемпотентность: та же карточка уже оценена в этом окне.
    const duplicate = await this.reviewsRepo
      .createQueryBuilder('r')
      .where('r.card_id = :cardId', { cardId: card.id })
      .andWhere('r.reviewed_at >= :since', {
        since: toSqlDateTime(new Date(now.getTime() - REVIEW_DEDUP_WINDOW_MS)),
      })
      .orderBy('r.reviewed_at', 'DESC')
      .addOrderBy('r.id', 'DESC')
      .getOne();

    if (duplicate) {
      return {
        card: this.toCardState(card),
        review: this.toReview(duplicate),
        duplicate: true,
        counters: await this.counters(now, newPerDay, productionPerDay),
      };
    }

    const answer = String(dto.answer ?? '').trim();
    const isProduction = dto.mode === 'production';

    // Лимит — после проверки дубля: повторная отправка уже записанной оценки
    // должна получать 200 с прежней записью, а не 429 на исчерпанном лимите.
    if (isProduction && (await this.productionRemaining(productionPerDay)) <= 0) {
      throw productionLimitError(productionPerDay);
    }

    // Модель оценивает смысл **до** записи: найденные ошибки уходят в журнал с
    // `sourceId` этой оценки сразу, не дожидаясь фоновой дистилляции (D29).
    // Модель может быть недоступна — тогда оценка владельца всё равно пишется,
    // а разбор уйдёт в фон (страховка ниже).
    const grade = isProduction && answer ? await this.gradeQuietly(card, lexeme, answer) : null;

    const scheduler = await this.schedulerPromise;
    const srsCard = deserializeSrsCard(card.srsJson, card.createdAt, scheduler);
    const previousReviewAt = isUsableDate(srsCard.lastReviewAt) ? srsCard.lastReviewAt : card.createdAt;
    const elapsedDays = Math.max(
      0,
      Math.floor((now.getTime() - previousReviewAt.getTime()) / MS_PER_DAY),
    );

    const result = scheduler.review({
      card: srsCard,
      grade: RATING_TO_GRADE[dto.rating],
      now,
    });
    const nextState = stateName(result.card.state);

    // Предложение модели: клиент присылает его только при переоценке, иначе
    // пишем то, что предложил градер (`null`, если модель не ответила). В режимах
    // узнавания колонка всегда `null`: модели там не было.
    const llmRating: ReviewRating | null = isProduction
      ? (dto.llmRating ?? grade?.suggestedRating ?? null)
      : null;

    const review = await this.cardsRepo.manager.transaction(async (manager) => {
      const saved = await manager.getRepository(ReviewEntity).save(
        manager.getRepository(ReviewEntity).create({
          cardId: card.id,
          lexemeId: card.lexemeId,
          direction: card.direction,
          mode: dto.mode ?? 'self',
          rating: dto.rating,
          llmRating,
          reviewedAt: now,
          elapsedDays,
        }),
      );

      await manager.getRepository(CardEntity).update(card.id, {
        srsJson: serializeSrsCard(result.card),
        dueAt: result.card.dueAt,
        state: nextState,
      });

      return saved;
    });

    if (isProduction && answer) {
      // Ошибки — сразу в журнал: дубли с будущим разбором схлопнет уникальный
      // индекс (тот же `excerptHash`, что и у дистиллятора).
      if (grade && grade.errors.length > 0) {
        await this.distill.recordErrors({
          source: 'review',
          sourceId: review.id,
          errors: grade.errors,
        });
      }

      // Страховка: полный ответ — в фоновый разбор (D29). «Пустые» ошибки модели
      // не должны означать, что в тексте ничего не было. `void`, а не `await`:
      // экран повторения не ждёт модель.
      void this.distill.enqueue({ source: 'review', sourceId: review.id, text: answer });
    }

    return {
      card: {
        id: card.id,
        direction: card.direction as CardDirection,
        state: nextState,
        dueAt: result.card.dueAt.toISOString(),
      },
      review: this.toReview(review),
      duplicate: false,
      counters: await this.counters(now, newPerDay, productionPerDay),
    };
  }

  /** Карточка + её лексема или 404 (`card_not_found`). */
  private async loadCardWithLexeme(
    cardId: number,
  ): Promise<{ card: CardEntity; lexeme: LexemeEntity }> {
    const card = await this.cardsRepo.findOne({ where: { id: cardId } });
    if (!card) {
      throw new NotFoundException({ code: 'card_not_found', message: 'Карточка не найдена' });
    }

    const lexeme = await this.lexemesRepo.findOne({ where: { id: card.lexemeId } });
    if (!lexeme) {
      throw new NotFoundException({
        code: 'card_not_found',
        message: 'Слово этой карточки удалено из словаря',
      });
    }

    return { card, lexeme };
  }

  // ─────────────────── разбор продуктивного ответа ───────────────────

  /**
   * Сколько продуктивных карточек ещё можно оценить сегодня.
   *
   * Считается SQL'ем (как `introducedToday`): оценки `mode = 'production'` за
   * календарный день сервера. `0` в настройке — продукция выключена.
   */
  private async productionRemaining(productionPerDay: number): Promise<number> {
    if (productionPerDay <= 0) return 0;

    const rows: Array<{ total: number | string }> = await this.reviewsRepo.query(
      `
        SELECT COUNT(*) AS total
          FROM "reviews"
         WHERE "mode" = 'production'
           AND date("reviewed_at") = date('now','localtime')
      `,
    );

    return Math.max(0, productionPerDay - Number(rows?.[0]?.total ?? 0));
  }

  /** Разбор ответа для записи оценки: ошибка модели не мешает самой оценке. */
  private async gradeQuietly(
    card: CardEntity,
    lexeme: LexemeEntity,
    answer: string,
  ): Promise<ProductionGrade | null> {
    try {
      return await this.gradeAnswer(card, lexeme, answer);
    } catch (e) {
      const code = e instanceof HttpException ? productionErrorCode(e) : 'error';
      this.logger.warn(
        `Продукция: разбор не выполнен (${code}) — оценка владельца записана без ошибок, ` +
          'разбор уйдёт в фоновую дистилляцию',
      );
      return null;
    }
  }

  /**
   * Оценка смысла через «мозг программы» (`settings.llm.brain`).
   *
   * Сначала — заготовка из кэша (экран мог только что спросить «проверить»), иначе
   * вызов шлюза с одним повтором на дефолтной модели каталога при `404`
   * (`llm_model_unavailable`). В лог — одна `info`-строка на вызов: `purpose`,
   * `model`, `ms`, `rating`, число ошибок. Текст ответа владельца в логах не
   * появляется (D27).
   */
  private async gradeAnswer(
    card: CardEntity,
    lexeme: LexemeEntity,
    answer: string,
  ): Promise<ProductionGrade> {
    const cacheKey = `${card.id}:${excerptHash(normalizeExcerpt(answer))}`;
    const cached = this.grades.get(cacheKey);
    if (cached && Date.now() - cached.at < PRODUCTION_GRADE_TTL_MS) return cached.grade;
    this.grades.delete(cacheKey);

    const topics = await this.topics.active();
    const knownTopics = new Set(topics.map((topic) => topic.code));
    const messages = buildProductionMessages(
      {
        word: lexeme.text,
        translation: lexeme.translation ?? '',
        context: lexeme.context,
        answer,
      },
      topics,
    );

    const brain = (await this.settingsService.getLlm()).brain;
    let model: string | undefined = brain || undefined;
    let fallbackUsed = false;

    for (;;) {
      const result = await this.llm.json({
        schema: productionResponseSchema,
        messages,
        temperature: 0,
        maxTokens: PRODUCTION_MAX_TOKENS,
        purpose: 'review_production',
        ...(model ? { model } : {}),
      });

      if (result.ok === true) {
        const grade = postProcessProduction(result.data, knownTopics, answer);
        this.rememberGrade(cacheKey, grade);

        this.logger.log(
          `Продукция: purpose=review_production model=${result.model} ms=${result.ms} ` +
            `rating=${grade.suggestedRating} closeness=${grade.closeness.toFixed(2)} ` +
            `errors=${grade.errors.length} dropped=${grade.dropped}`,
        );

        return grade;
      }

      if (result.code === 'llm_model_unavailable' && model && !fallbackUsed) {
        const next = fallbackModel('brain', model);
        this.logger.warn(`Продукция: модель ${model} недоступна — повторяю на ${next}`);
        model = next;
        fallbackUsed = true;
        continue;
      }

      throw productionLlmError(result.code, result.message);
    }
  }

  /** Запомнить заготовку оценки и не дать кэшу расти без границ. */
  private rememberGrade(cacheKey: string, grade: ProductionGrade): void {
    this.grades.set(cacheKey, { at: Date.now(), grade });

    while (this.grades.size > PRODUCTION_GRADE_CACHE_MAX) {
      const oldest = this.grades.keys().next().value;
      if (oldest === undefined) break;
      this.grades.delete(oldest);
    }
  }

  // ───────────────────────── helpers ─────────────────────────

  private toCardState(card: CardEntity): ReviewResult['card'] {
    return {
      id: card.id,
      direction: card.direction as CardDirection,
      state: card.state,
      dueAt: card.dueAt ? card.dueAt.toISOString() : null,
    };
  }

  private toReview(review: ReviewEntity): ReviewResult['review'] {
    return {
      id: review.id,
      rating: review.rating as ReviewRating,
      mode: review.mode,
      reviewedAt: review.reviewedAt.toISOString(),
      elapsedDays: review.elapsedDays,
      llmRating: (review.llmRating as ReviewRating | null) ?? null,
    };
  }
}

/** Код ошибки продуктивного разбора из исключения (`llm_unavailable`, …). */
function productionErrorCode(error: HttpException): string {
  const response = error.getResponse();
  if (response && typeof response === 'object' && 'code' in response) {
    return String((response as { code?: unknown }).code ?? error.getStatus());
  }
  return String(error.getStatus());
}

/**
 * Лимит продуктивных повторов исчерпан — `429 production_limit`.
 *
 * Текст без кодов и без «ошибка сервера»: экран показывает его владельцу как
 * есть (`DESIGN.md` §5), поэтому он объясняет, что делать дальше.
 */
function productionLimitError(productionPerDay: number): HttpException {
  const message =
    productionPerDay > 0
      ? `Продуктивных повторов на сегодня не осталось (${productionPerDay} из ${productionPerDay}) — ` +
        'вернитесь завтра или повторите в режиме самооценки'
      : 'Продуктивные повторы выключены в настройках — включите их в «Настройках» ' +
        'или повторите карточку в режиме самооценки';

  return new HttpException({ code: 'production_limit', message }, HttpStatus.TOO_MANY_REQUESTS);
}

/**
 * Коды шлюза → HTTP-статус и человеческий текст (как в `TranslationService`).
 *
 * 503 — «репетитора нет»: нет ключа, прокси, модели или исчерпана дневная квота.
 * Карточка и очередь при этом целы, узнавание работает; владелец видит одно
 * понятное предложение, а не код провайдера. 502 — модель ответила мусором.
 */
function productionLlmError(code: string, details: string): HttpException {
  const mapped =
    code === 'llm_invalid_json'
      ? {
          status: HttpStatus.BAD_GATEWAY,
          message: 'Модель ответила непонятно — попробуйте ещё раз',
        }
      : {
          status: HttpStatus.SERVICE_UNAVAILABLE,
          message: 'Репетитор сейчас недоступен — повторите позже',
        };

  return new HttpException(
    { code, message: mapped.message, details: String(details ?? '').slice(0, 200) },
    mapped.status,
  );
}

/** Дата пригодна для арифметики (не `null` и не `Invalid Date`). */
function isUsableDate(value: Date | null | undefined): value is Date {
  return Boolean(value) && !Number.isNaN((value as Date).getTime());
}

/** Перемешивание (Фишер–Йетс): правильный ответ не должен стоять на месте. */
function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
