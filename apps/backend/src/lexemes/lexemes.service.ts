import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BookEntity } from '../books/entities/book.entity';
import { CardsService } from '../cards/cards.service';
import { parseDbDate } from '../database/datetime';
import { LexemeEntity } from './entities/lexeme.entity';
import {
  CreateLexemeDto,
  MANUAL_CONTEXT_MAX,
  MANUAL_TEXT_MAX,
  MANUAL_TRANSLATION_MAX,
} from './dto/create-lexeme.dto';
import { UpdateLexemeDto } from './dto/update-lexeme.dto';
import { LexemeSort, LexemeSource, LexemeStatus, ListLexemesQueryDto } from './dto/list-lexemes-query.dto';

/** Оценка слова из журнала `reviews` (последние 5 — для детали строки). */
export interface LexemeReviewEntry {
  /** Когда оценили (ISO, UTC). */
  reviewedAt: string;
  /** Оценка FSRS: `again` | `hard` | `good` | `easy`. */
  rating: string;
  /** Направление карточки на момент оценки. */
  direction: string;
  /** Сценарий ответа: `self` | `choice`. */
  mode: string;
}

/** Прогресс слова, свёрнутый из его карточек (один JOIN/агрегат, без N+1). */
export interface LexemeProgress {
  /** Статус слова — он же фильтр списка. */
  status: LexemeStatus;
  /** Состояние FSRS карточки «слово → перевод» (`null` — карточки нет). */
  wordTrState: string | null;
  /** Состояние FSRS карточки «перевод → слово». */
  trWordState: string | null;
  /** Ближайшее повторение среди карточек (ISO, UTC); `null` — новых ещё не было. */
  nextDueAt: string | null;
  /** Максимальный интервал карточек в сутках: по нему слово и становится зрелым. */
  maxIntervalDays: number;
  /** Сколько раз слово оценивали. */
  reviews: number;
  /** Последняя оценка (ISO, UTC). */
  lastReviewedAt: string | null;
}

/** Слово в ответах API. */
export interface Lexeme {
  id: number;
  /** Слово или фраза (нормализованный вид). */
  text: string;
  /** Перевод; `null` — словарь статью не дал (только у книжных слов). */
  translation: string | null;
  /** Предложение-контекст (у ручных слов может быть пустым). */
  context: string;
  /** Откуда слово: из книги или добавлено вручную. */
  source: LexemeSource;
  /** Книга-источник; `null` — слово ручное. */
  sourceBookId: number | null;
  /** Книга, если она ещё существует: по нему строится «Открыть в книге». */
  bookId: number | null;
  /** Название книги-источника; `null` — книги нет или она удалена. */
  bookTitle: string | null;
  sourceChapterIndex: number;
  sourceOffset: number;
  /** Статус слова (`new | learning | mature`) — вычислен из карточек. */
  status: LexemeStatus;
  createdAt: string;
  progress: LexemeProgress;
  /** Последние оценки (до 5, свежие сверху) — история повторений строки. */
  recentReviews: LexemeReviewEntry[];
  /**
   * `true` — `POST /api/lexemes` вернул уже существующую запись (HTTP 200),
   * а не создал новую (HTTP 201).
   */
  existing?: boolean;
}

/** Счётчики словаря для заголовка экрана (по всему словарю, без фильтров). */
export interface LexemeCounts {
  total: number;
  new: number;
  learning: number;
  mature: number;
}

/** Ответ `GET /api/lexemes`. */
export interface LexemeList {
  items: Lexeme[];
  /** Сколько слов подходит под фильтры (для листания). */
  total: number;
  /** Сколько слов всего и в каком они состоянии (заголовочные счётчики). */
  counts: LexemeCounts;
}

/** Ответ `GET /api/lexemes/word-of-day` — «слово дня» на главной. */
export interface WordOfDay {
  /** Слово или фраза в том же виде, что в словаре. */
  text: string;
  /** Перевод; `null` — в словаре нет ни одного перевода. */
  translation: string | null;
  /** Предложение, в котором слово встретилось; `''` — контекста нет. */
  context: string;
}

/** Ответ `POST /api/lexemes` внутри сервиса: слово и признак «создали сейчас». */
export interface LexemeCreated {
  /** `true` — строка появилась (201), `false` — уже была (200). */
  created: boolean;
  item: Lexeme;
}

/** Лимит по умолчанию для `GET /api/lexemes`. */
const DEFAULT_LIMIT = 50;

/** Сколько последних оценок отдаём в детали строки. */
const RECENT_REVIEWS = 5;

/**
 * Порог «освоенного» слова в сутках: интервал карточки ≥ 21 дня считается
 * зрелым (как в Anki). Константа — чтобы порог можно было менять в одном месте.
 */
const MATURE_INTERVAL_DAYS = 21;

/** Порядок сортировки → SQL (whitelist: в запрос попадают только эти строки). */
const ORDER_BY: Record<LexemeSort, string> = {
  created: 'l.created_at DESC, l.id DESC',
  alpha: 'LOWER(l.text) ASC, l.id ASC',
  due: '(due_at IS NULL) ASC, due_at ASC, l.id ASC',
};

/** Строка выборки списка (сырой SQL: джойн с книгами и агрегат по карточкам). */
interface LexemeRow {
  id: number;
  text: string;
  translation: string | null;
  context: string;
  source_book_id: number | null;
  source_chapter_index: number;
  source_offset: number;
  created_at: string;
  book_id: number | null;
  book_title: string | null;
  word_tr_state: string | null;
  tr_word_state: string | null;
  next_due_at: string | null;
  due_at: string | null;
  max_interval_days: number | string | null;
  reviews_count: number | string | null;
  last_reviewed_at: string | null;
  status: LexemeStatus;
}

/** Строка выборки оценок (история слова). */
interface ReviewRow {
  lexeme_id: number;
  reviewed_at: string;
  rating: string;
  direction: string;
  mode: string;
}

/**
 * Условие статуса слова — вычисляется из карточек, а не хранится в `lexemes`.
 *
 *  - `new` — ни одной оценки: спрашивать ещё не начинали;
 *  - `mature` — максимальный интервал карточек дошёл до `MATURE_INTERVAL_DAYS`;
 *  - `learning` — оценки есть, но интервал короче порога.
 *
 * Выражение используется и в `SELECT`, и в `HAVING`, поэтому вынесено в константу:
 * повторять логику статуса в двух местах — гарантированное расхождение.
 * `json_extract` — путь к `scheduledDays` внутри `cards.srs_json` (снимок FSRS);
 * `json_valid` защищает от битого JSON (карточка тогда считается новой).
 */
const STATUS_EXPR = `
  CASE
    WHEN (SELECT COUNT(*) FROM "reviews" r WHERE r.lexeme_id = l.id) = 0 THEN 'new'
    WHEN COALESCE(
           MAX(
             CASE WHEN json_valid(c.srs_json)
                  THEN CAST(json_extract(c.srs_json, '$.scheduledDays') AS REAL)
             END
           ),
           0
         ) >= ${MATURE_INTERVAL_DAYS} THEN 'mature'
    ELSE 'learning'
  END`;

/** Общая часть `SELECT` для списка и одной записи (одна логика прогресса). */
const SELECT_LIST = `
  SELECT
    l.id AS id,
    l.text AS text,
    l.translation AS translation,
    l.context AS context,
    l.source_book_id AS source_book_id,
    l.source_chapter_index AS source_chapter_index,
    l.source_offset AS source_offset,
    l.created_at AS created_at,
    b.id AS book_id,
    b.title AS book_title,
    MAX(CASE WHEN c.direction = 'word_tr' THEN c.state END) AS word_tr_state,
    MAX(CASE WHEN c.direction = 'tr_word' THEN c.state END) AS tr_word_state,
    MIN(CASE WHEN c.state <> 'new' AND c.due_at IS NOT NULL THEN c.due_at END) AS next_due_at,
    MIN(c.due_at) AS due_at,
    MAX(
      CASE WHEN json_valid(c.srs_json)
           THEN CAST(json_extract(c.srs_json, '$.scheduledDays') AS REAL)
      END
    ) AS max_interval_days,
    (SELECT COUNT(*) FROM "reviews" r WHERE r.lexeme_id = l.id) AS reviews_count,
    (SELECT MAX(r.reviewed_at) FROM "reviews" r WHERE r.lexeme_id = l.id) AS last_reviewed_at,
    ${STATUS_EXPR} AS status
  FROM "lexemes" l
  LEFT JOIN "books" b ON b.id = l.source_book_id AND b.deleted_at IS NULL
  LEFT JOIN "cards" c ON c.lexeme_id = l.id AND c.deleted_at IS NULL
  WHERE l.deleted_at IS NULL`;

/** Группировка: одна строка на слово, прогресс — агрегаты по его карточкам. */
const GROUP_BY = 'GROUP BY l.id';

/**
 * Словарь (`lexemes`): список слов, ручное добавление, правка, удаление.
 *
 * Владелец в приложении один, поэтому словарь не привязан к `userId` (как и
 * библиотека книг): слово, добавленное на телефоне, видно на ноутбуке.
 *
 * Слово — первичный объект (D20), карточки повторения производные: их создаёт
 * `CardsService.ensureForLexeme` (идемпотентно), а статус слова
 * (`new | learning | mature`) всегда считается из карточек, а не дублируется
 * в `lexemes.status` — иначе после повторений он бы врал.
 *
 * Все ручки — под JWT (см. контроллер). Ошибки — `{ code, message }`:
 * `book_not_found` (404 — книги нет или она удалена), `lexeme_not_found`
 * (404 — слова нет или оно мягко удалено), `invalid_lexeme` (400 — не прошли
 * пределы ручного ввода).
 */
@Injectable()
export class LexemesService {
  private readonly logger = new Logger(LexemesService.name);

  constructor(
    @InjectRepository(LexemeEntity)
    private readonly lexemesRepo: Repository<LexemeEntity>,
    @InjectRepository(BookEntity)
    private readonly booksRepo: Repository<BookEntity>,
    private readonly cardsService: CardsService,
  ) {}

  // ───────────────────────── создание ─────────────────────────

  /**
   * Добавляет слово: из книги (`sourceBookId` есть) или вручную (нет).
   *
   * Идемпотентно в обоих режимах, различается только ключ:
   *  - книжное слово — `(книга, глава, смещение, text)`;
   *  - ручное — `LOWER(text)` среди ручных слов (книжные не конфликтуют: одно и
   *    то же слово из книги и из ручного ввода — разные записи с разным контекстом).
   *
   * Повтор возвращает существующую строку (`created: false` → HTTP 200), новый
   * ввод — 201. Мягко удалённую строку с тем же ключом «оживляем», иначе упёрлись
   * бы в уникальный индекс.
   */
  async create(dto: CreateLexemeDto): Promise<LexemeCreated> {
    return dto.sourceBookId === undefined || dto.sourceBookId === null
      ? this.createManual(dto)
      : this.createFromBook(dto);
  }

  /** Ручное добавление из раздела «Словарь»: слово, перевод, необязательный контекст. */
  private async createManual(dto: CreateLexemeDto): Promise<LexemeCreated> {
    const text = dto.text.trim();
    const translation = (dto.translation ?? '').trim();
    const context = (dto.context ?? '').trim();

    if (text.length > MANUAL_TEXT_MAX) {
      throw new BadRequestException({
        code: 'invalid_lexeme',
        message: `Слово или фраза — до ${MANUAL_TEXT_MAX} символов`,
      });
    }
    if (!translation) {
      throw new BadRequestException({
        code: 'invalid_lexeme',
        message: 'Без перевода нечего спрашивать — добавьте перевод',
      });
    }
    if (translation.length > MANUAL_TRANSLATION_MAX) {
      throw new BadRequestException({
        code: 'invalid_lexeme',
        message: `Перевод — до ${MANUAL_TRANSLATION_MAX} символов`,
      });
    }
    if (context.length > MANUAL_CONTEXT_MAX) {
      throw new BadRequestException({
        code: 'invalid_lexeme',
        message: `Контекст — до ${MANUAL_CONTEXT_MAX} символов`,
      });
    }

    const key = text.toLowerCase();
    // withDeleted: мягко удалённое слово с тем же текстом «оживляем» — иначе
    // частичный уникальный индекс (LOWER(text) среди ручных) не даст вставить.
    // Живую строку предпочитаем удалённой: словарь должен вернуть то слово,
    // которое сейчас в списке, а не его старую копию.
    const duplicates = await this.lexemesRepo
      .createQueryBuilder('l')
      .withDeleted()
      .where('l.source_book_id IS NULL')
      .andWhere('LOWER(l.text) = :key', { key })
      .orderBy('l.id', 'DESC')
      .limit(5)
      .getMany();

    const existing = duplicates.find((row) => !row.deletedAt) ?? duplicates[0];
    if (existing) {
      if (existing.deletedAt) {
        await this.lexemesRepo.restore(existing.id);
        await this.cardsService.restoreForLexeme(existing.id);
      }
      // Повтор не перезаписывает запись: перевод правят через `PATCH`, а не
      // повторной отправкой формы (иначе случайный повтор затирал бы правку).
      await this.ensureCards(existing.id);
      return { created: false, item: await this.getItem(existing.id) };
    }

    const created = this.lexemesRepo.create({
      text,
      translation,
      context,
      sourceBookId: null,
      sourceChapterIndex: 0,
      sourceOffset: 0,
      status: 'new',
    });

    let saved: LexemeEntity;
    try {
      saved = await this.lexemesRepo.save(created);
    } catch (error) {
      // Гонка двух быстрых отправок: вторая упирается в частичный уникальный
      // индекс. Побеждает первая запись — отдаём её, а не ошибку.
      const row = await this.lexemesRepo
        .createQueryBuilder('l')
        .withDeleted()
        .where('l.source_book_id IS NULL')
        .andWhere('LOWER(l.text) = :key', { key })
        .orderBy('l.id', 'DESC')
        .getOne();
      if (!row) throw error;
      return { created: false, item: await this.getItem(row.id) };
    }

    await this.ensureCards(saved.id);
    this.logger.log(`Слово «${text}» добавлено вручную (#${saved.id})`);
    return { created: true, item: await this.getItem(saved.id) };
  }

  /**
   * Добавляет слово из книги (читалка).
   *
   * Идемпотентно: то же слово из того же места (`sourceBookId + глава +
   * смещение + text`) второй раз не вставляется — возвращаем существующую
   * строку с `created: false` (HTTP 200).
   */
  private async createFromBook(dto: CreateLexemeDto): Promise<LexemeCreated> {
    const sourceBookId = dto.sourceBookId as number;

    // Валидация тела — до обращения к книге: невалидный запрос должен получить
    // 400 независимо от того, существует ли `sourceBookId`. Иначе пустой контекст
    // на несуществующей книге отвечал бы 404 `book_not_found`, и клиент чинил бы
    // не ту ошибку. 404 остаётся только для валидного тела с пропавшей книгой.
    const context = (dto.context ?? '').trim();
    if (!context) {
      throw new BadRequestException({
        code: 'invalid_lexeme',
        message: 'Для слова из книги нужен контекст — предложение, в котором оно встретилось',
      });
    }

    await this.requireBook(sourceBookId);

    const key = {
      text: dto.text.trim(),
      sourceBookId,
      sourceChapterIndex: dto.sourceChapterIndex ?? 0,
      sourceOffset: dto.sourceOffset ?? 0,
    };

    // withDeleted: мягко удалённая строка с тем же ключом тоже считается «уже есть».
    const existing = await this.lexemesRepo.findOne({ where: key, withDeleted: true });
    if (existing) {
      if (existing.deletedAt) {
        await this.lexemesRepo.restore(existing.id);
        await this.cardsService.restoreForLexeme(existing.id);
      }
      const translation = dto.translation?.trim() ? dto.translation.trim() : existing.translation;
      if (translation !== existing.translation || context !== existing.context) {
        await this.lexemesRepo.update(existing.id, { translation, context });
      }
      // Перевод мог появиться позже первого сохранения слова — карточки
      // создаём тогда же (идемпотентно: уже существующие не трогаются).
      await this.ensureCards(existing.id);
      return { created: false, item: await this.getItem(existing.id) };
    }

    const created = this.lexemesRepo.create({
      ...key,
      translation: dto.translation?.trim() ? dto.translation.trim() : null,
      context,
      status: 'new',
    });

    let saved: LexemeEntity;
    try {
      saved = await this.lexemesRepo.save(created);
    } catch (error) {
      // Гонка двух быстрых тапов: оба прошли проверку, второй упёрся в уникальный
      // индекс. Побеждает первая запись — отдаём её, а не ошибку.
      const row = await this.lexemesRepo.findOne({ where: key, withDeleted: true });
      if (!row) throw error;
      return { created: false, item: await this.getItem(row.id) };
    }

    await this.ensureCards(saved.id);
    return { created: true, item: await this.getItem(saved.id) };
  }

  // ───────────────────────── чтение ─────────────────────────

  /**
   * Список словаря: один запрос с `LEFT JOIN cards` + агрегат прогресса.
   *
   * Никаких запросов в цикле: статус, состояние карточек, ближайшее повторение и
   * интервал приходят из одного `GROUP BY`, история последних оценок — вторым
   * запросом на всю страницу (`IN (...)`), а не по строке.
   */
  async list(query: ListLexemesQueryDto): Promise<LexemeList> {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const offset = query.offset ?? 0;

    const where: string[] = [];
    const params: unknown[] = [];

    if (query.query) {
      // LIKE с экранированием: `%`/`_` в пользовательском вводе иначе ломают поиск.
      const pattern = `%${escapeLike(query.query.toLowerCase())}%`;
      where.push(
        `(LOWER(l.text) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(l.translation, '')) LIKE ? ESCAPE '\\')`,
      );
      params.push(pattern, pattern);
    }
    if (query.source === 'manual') where.push('l.source_book_id IS NULL');
    if (query.source === 'book') where.push('l.source_book_id IS NOT NULL');

    const having: string[] = [];
    const havingParams: unknown[] = [];
    if (query.status) {
      having.push(`${STATUS_EXPR} = ?`);
      havingParams.push(query.status);
    }

    const filters = where.length ? ` AND ${where.join(' AND ')}` : '';
    const havingSql = having.length ? ` HAVING ${having.join(' AND ')}` : '';

    const rows: LexemeRow[] = await this.lexemesRepo.query(
      `
        ${SELECT_LIST}${filters}
        ${GROUP_BY}${havingSql}
        ORDER BY ${ORDER_BY[query.sort ?? 'created']}
        LIMIT ? OFFSET ?
      `,
      [...params, ...havingParams, limit, offset],
    );

    const total = await this.countRows(filters, params, havingSql, havingParams);
    const counts = await this.countStatuses();
    const reviews = await this.reviewsFor(rows.map((row) => Number(row.id)));

    return {
      items: rows.map((row) => toLexeme(row, reviews)),
      total,
      counts,
    };
  }

  /**
   * Одно слово в том же виде, что и элемент списка.
   *
   * Используется ответами `POST`/`PATCH`, чтобы клиент получил свежий статус и
   * прогресс, а не «заготовку» (после правки перевода карточки уже другие).
   */
  async getItem(id: number): Promise<Lexeme> {
    const rows: LexemeRow[] = await this.lexemesRepo.query(
      `${SELECT_LIST} AND l.id = ? ${GROUP_BY}`,
      [id],
    );

    const row = rows[0];
    if (!row) {
      throw new NotFoundException({ code: 'lexeme_not_found', message: 'Слова нет в словаре' });
    }

    const reviews = await this.reviewsFor([Number(row.id)]);
    return toLexeme(row, reviews);
  }

  // ───────────────────────── «слово дня» ─────────────────────────

  /**
   * Одно слово «на сегодня» — для блока «Слово дня» на главной.
   *
   * Выбор детерминированный и без хранения: смещение = номер локального дня
   * от эпохи по модулю числа слов. Поэтому SSR и браузер получают одно и то же
   * слово (никакого `Math.random()` и никакой миграции под «выбор дня»), а завтра
   * слово меняется само.
   *
   * Предпочитаем слова с переводом: карточка без перевода на главной бесполезна.
   * Слова без перевода попадают в выбор, только если перевода нет ни у одного.
   * Два запроса (счётчики и одна строка) — в память словарь не тянем.
   */
  async wordOfDay(): Promise<WordOfDay | null> {
    const counters: Array<{
      day: number | string;
      translated: number | string;
      total: number | string;
    }> = await this.lexemesRepo.query(`
      SELECT
        CAST(julianday(date('now', 'localtime')) AS INTEGER) - 2440588 AS day,
        COALESCE((
          SELECT COUNT(*) FROM "lexemes"
          WHERE deleted_at IS NULL AND translation IS NOT NULL
        ), 0) AS translated,
        COALESCE((SELECT COUNT(*) FROM "lexemes" WHERE deleted_at IS NULL), 0) AS total
    `);

    const translated = Number(counters[0]?.translated ?? 0);
    const total = Number(counters[0]?.total ?? 0);
    const size = translated > 0 ? translated : total;
    if (size <= 0) return null;

    const day = Number(counters[0]?.day ?? 0);
    // Остаток берём положительным: номер дня от эпохи всегда больше нуля, но
    // двойная нормализация не стоит ничего и не зависит от знака.
    const offset = ((day % size) + size) % size;
    const onlyTranslated = translated > 0 ? 'AND translation IS NOT NULL' : '';

    const rows: Array<{ text: string; translation: string | null; context: string | null }> =
      await this.lexemesRepo.query(
        `
          SELECT text, translation, context FROM "lexemes"
          WHERE deleted_at IS NULL ${onlyTranslated}
          ORDER BY id ASC
          LIMIT 1 OFFSET ?
        `,
        [offset],
      );

    const row = rows[0];
    if (!row) return null;

    return {
      text: String(row.text),
      translation: row.translation ?? null,
      context: row.context ?? '',
    };
  }

  // ───────────────────────── правка и удаление ─────────────────────────

  /**
   * Правит перевод и контекст слова.
   *
   * `text` не меняется (идентичность записи), FSRS-состояние не сбрасывается:
   * лицо и оборот карточек считаются из лексемы при каждой выдаче, поэтому новый
   * перевод сразу виден в повторении, а `srs_json`/`reviews` остаются на месте.
   * Если перевода раньше не было, карточки появляются этим же вызовом.
   */
  async update(id: number, dto: UpdateLexemeDto): Promise<Lexeme> {
    const row = await this.lexemesRepo.findOne({ where: { id } });
    if (!row) {
      throw new NotFoundException({ code: 'lexeme_not_found', message: 'Слова нет в словаре' });
    }

    const patch: Partial<LexemeEntity> = {};

    if (dto.translation !== undefined) {
      const translation = (dto.translation ?? '').trim();
      if (!translation) {
        throw new BadRequestException({
          code: 'invalid_lexeme',
          message: 'Без перевода нечего спрашивать — добавьте перевод',
        });
      }
      patch.translation = translation;
    }

    if (dto.context !== undefined) {
      patch.context = (dto.context ?? '').trim();
    }

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException({
        code: 'nothing_to_update',
        message: 'Менять можно перевод и контекст',
      });
    }

    await this.lexemesRepo.update(id, patch);
    await this.ensureCards(id);

    return this.getItem(id);
  }

  /**
   * Мягкое удаление: слово уходит из списка, его карточки — из очереди и счётчиков.
   *
   * Карточки тоже помечаются удалёнными (`CardsService.removeForLexeme`): очередь
   * и так отбрасывает слова с `deleted_at`, но так прогресс не «всплывает», если
   * слово когда-нибудь восстановят, и таблица `cards` не расходится со словарём.
   */
  async remove(id: number): Promise<{ ok: true }> {
    const row = await this.lexemesRepo.findOne({ where: { id } });
    if (!row) {
      throw new NotFoundException({ code: 'lexeme_not_found', message: 'Слова нет в словаре' });
    }

    await this.lexemesRepo.softDelete(row.id);
    await this.cardsService.removeForLexeme(row.id);
    this.logger.log(`Слово «${row.text}» убрано из словаря (#${row.id})`);
    return { ok: true };
  }

  // ───────────────────────── helpers ─────────────────────────

  /** Сколько слов подходит под фильтры (для листания) — тот же агрегат, без страницы. */
  private async countRows(
    filters: string,
    params: unknown[],
    havingSql: string,
    havingParams: unknown[],
  ): Promise<number> {
    const rows: Array<{ total: number | string }> = await this.lexemesRepo.query(
      `
        SELECT COUNT(*) AS total FROM (
          SELECT l.id AS id
          FROM "lexemes" l
          LEFT JOIN "cards" c ON c.lexeme_id = l.id AND c.deleted_at IS NULL
          WHERE l.deleted_at IS NULL${filters}
          ${GROUP_BY}${havingSql}
        ) t
      `,
      [...params, ...havingParams],
    );

    return Number(rows[0]?.total ?? 0);
  }

  /**
   * Счётчики заголовка: всего / новых / в повторении / освоенных.
   *
   * Считаются по всему словарю (не по фильтру): это обзор, а не размер выдачи.
   */
  private async countStatuses(): Promise<LexemeCounts> {
    const rows: Array<{
      total: number | string;
      new_count: number | string | null;
      learning_count: number | string | null;
      mature_count: number | string | null;
    }> = await this.lexemesRepo.query(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN t.status = 'new' THEN 1 ELSE 0 END) AS new_count,
        SUM(CASE WHEN t.status = 'learning' THEN 1 ELSE 0 END) AS learning_count,
        SUM(CASE WHEN t.status = 'mature' THEN 1 ELSE 0 END) AS mature_count
      FROM (
        SELECT l.id AS id, ${STATUS_EXPR} AS status
        FROM "lexemes" l
        LEFT JOIN "cards" c ON c.lexeme_id = l.id AND c.deleted_at IS NULL
        WHERE l.deleted_at IS NULL
        ${GROUP_BY}
      ) t
    `);

    const row = rows[0];
    return {
      total: Number(row?.total ?? 0),
      new: Number(row?.new_count ?? 0),
      learning: Number(row?.learning_count ?? 0),
      mature: Number(row?.mature_count ?? 0),
    };
  }

  /** Последние оценки для страницы списка — одним запросом по `IN (...)`. */
  private async reviewsFor(ids: number[]): Promise<Map<number, LexemeReviewEntry[]>> {
    const map = new Map<number, LexemeReviewEntry[]>();
    if (ids.length === 0) return map;

    const placeholders = ids.map(() => '?').join(', ');
    const rows: ReviewRow[] = await this.lexemesRepo.query(
      `
        SELECT r.lexeme_id AS lexeme_id,
               r.reviewed_at AS reviewed_at,
               r.rating AS rating,
               r.direction AS direction,
               r.mode AS mode
        FROM "reviews" r
        WHERE r.lexeme_id IN (${placeholders})
        ORDER BY r.lexeme_id ASC, r.reviewed_at DESC, r.id DESC
      `,
      ids,
    );

    for (const row of rows) {
      const lexemeId = Number(row.lexeme_id);
      const list = map.get(lexemeId) ?? [];
      if (list.length >= RECENT_REVIEWS) continue;
      list.push({
        reviewedAt: toIso(row.reviewed_at),
        rating: row.rating,
        direction: row.direction,
        mode: row.mode,
      });
      map.set(lexemeId, list);
    }

    return map;
  }

  /**
   * Карточки повторения — производные от лексемы (D20).
   *
   * Вызывается из сервиса, а не из контроллера: карточка должна появиться при
   * любом способе добавления слова (читалка, ручной ввод) и при появлении
   * перевода. Ошибка здесь не должна ломать сохранение слова: карточки
   * добиваются бэкфиллом при старте модуля карточек.
   */
  private async ensureCards(lexemeId: number): Promise<void> {
    try {
      const row = await this.lexemesRepo.findOne({ where: { id: lexemeId } });
      if (!row || !row.translation?.trim()) return;
      await this.cardsService.ensureForLexeme({
        id: row.id,
        translation: row.translation,
        createdAt: row.createdAt,
      });
    } catch (e) {
      this.logger.warn(
        `Не удалось создать карточки для слова #${lexemeId}: ${
          e instanceof Error ? e.message : e
        }`,
      );
    }
  }

  /** Книга по id или 404 (удалённые TypeORM отсекает сам). */
  private async requireBook(id: number): Promise<BookEntity> {
    const book = Number.isFinite(id) ? await this.booksRepo.findOne({ where: { id } }) : null;
    if (!book) {
      throw new NotFoundException({ code: 'book_not_found', message: 'Книга не найдена' });
    }
    return book;
  }
}

// ───────────────────────── чистые функции ─────────────────────────

/** `%`, `_` и `\` в пользовательском вводе — литералы, а не шаблон LIKE. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Дата из строки SQLite → ISO (UTC); пусто/битое — `null`. */
function toIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = parseDbDate(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Строка выборки → элемент ответа API (прогресс сведён из агрегатов). */
function toLexeme(row: LexemeRow, reviews: Map<number, LexemeReviewEntry[]>): Lexeme {
  const id = Number(row.id);
  const sourceBookId = row.source_book_id === null ? null : Number(row.source_book_id);
  const maxIntervalDays = Number(row.max_interval_days ?? 0);
  const progress: LexemeProgress = {
    status: row.status,
    wordTrState: row.word_tr_state ?? null,
    trWordState: row.tr_word_state ?? null,
    nextDueAt: toIso(row.next_due_at),
    maxIntervalDays: Number.isFinite(maxIntervalDays)
      ? Math.round(maxIntervalDays * 10) / 10
      : 0,
    reviews: Number(row.reviews_count ?? 0),
    lastReviewedAt: toIso(row.last_reviewed_at),
  };

  return {
    id,
    text: row.text,
    translation: row.translation ?? null,
    context: row.context ?? '',
    source: sourceBookId === null ? 'manual' : 'book',
    sourceBookId,
    bookId: row.book_id === null ? null : Number(row.book_id),
    bookTitle: row.book_title ?? null,
    sourceChapterIndex: Number(row.source_chapter_index ?? 0),
    sourceOffset: Number(row.source_offset ?? 0),
    status: row.status,
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
    progress,
    recentReviews: reviews.get(id) ?? [],
  };
}
