import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { parseDbDate, toSqlDateTime } from '../database/datetime';
import { LexemeEntity } from '../lexemes/entities/lexeme.entity';
import { SettingsService } from '../settings/settings.service';
import { DistillService } from '../errors/distill.service';
import { CreateReviewDto, ReviewRating } from './dto/create-review.dto';
import { CardEntity } from './entities/card.entity';
import { ReviewEntity } from './entities/review.entity';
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
 *    `cards.srs_json` + `due_at` + `state`, а сама оценка — строкой в `reviews`.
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

  constructor(
    @InjectRepository(CardEntity)
    private readonly cardsRepo: Repository<CardEntity>,
    @InjectRepository(ReviewEntity)
    private readonly reviewsRepo: Repository<ReviewEntity>,
    @InjectRepository(LexemeEntity)
    private readonly lexemesRepo: Repository<LexemeEntity>,
    private readonly settingsService: SettingsService,
    private readonly distill: DistillService,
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
    const { newPerDay } = await this.settingsService.getCards();
    const counters = await this.counters(now, newPerDay);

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
   */
  private async counters(now: Date, newPerDay: number): Promise<DayCounters> {
    const rows: Array<{
      due: number;
      newTotal: number;
      introducedToday: number;
      done: number;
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
            WHERE date(r.reviewed_at) = date('now','localtime')) AS done
      `,
      [toSqlDateTime(now)],
    );

    const row = rows[0] ?? { due: 0, newTotal: 0, introducedToday: 0, done: 0 };
    const introducedToday = Number(row.introducedToday ?? 0);

    return {
      due: Number(row.due ?? 0),
      newTotal: Number(row.newTotal ?? 0),
      newRemaining: Math.max(0, newPerDay - introducedToday),
      done: Number(row.done ?? 0),
      newPerDay,
    };
  }

  // ───────────────────────── оценка ─────────────────────────

  /**
   * Применяет оценку к карточке.
   *
   * 1. Карточка и её лексема должны существовать (удалённая лексема — 404).
   * 2. Идемпотентность: оценка той же карточки в пределах 5 секунд не пишется
   *    второй раз — двойной клик по кнопке не должен «съесть» два повторения.
   * 3. FSRS пересчитывает состояние; `srsJson` + `dueAt` + `state` обновляются,
   *    оценка пишется в `reviews` с `elapsedDays` (от предыдущей оценки или от
   *    создания карточки).
   * 4. Возвращаются состояние карточки и счётчики дня.
   */
  async createReview(dto: CreateReviewDto): Promise<ReviewResult> {
    const now = new Date();
    const { newPerDay } = await this.settingsService.getCards();

    const card = await this.cardsRepo.findOne({ where: { id: dto.cardId } });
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
        counters: await this.counters(now, newPerDay),
      };
    }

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

    const review = await this.cardsRepo.manager.transaction(async (manager) => {
      const saved = await manager.getRepository(ReviewEntity).save(
        manager.getRepository(ReviewEntity).create({
          cardId: card.id,
          lexemeId: card.lexemeId,
          direction: card.direction,
          mode: dto.mode ?? 'self',
          rating: dto.rating,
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

    // Продуктивный ответ — текст владельца: после сохранения оценки он уходит
    // в фоновый разбор ошибок (`source = 'review'`, D26 → D29). `void`, а не
    // `await`: экран повторения не должен ждать модель.
    const answer = String(dto.answer ?? '').trim();
    if (dto.mode === 'production' && answer) {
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
      counters: await this.counters(now, newPerDay),
    };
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
    };
  }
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
