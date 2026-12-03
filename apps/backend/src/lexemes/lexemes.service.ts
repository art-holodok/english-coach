import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BookEntity } from '../books/entities/book.entity';
import { CardsService } from '../cards/cards.service';
import { LexemeEntity } from './entities/lexeme.entity';
import { CreateLexemeDto } from './dto/create-lexeme.dto';
import { ListLexemesQueryDto } from './dto/list-lexemes-query.dto';

/** Слово из книги в ответах API. */
export interface Lexeme {
  id: number;
  /** Слово или фраза (нормализованный вид). */
  text: string;
  /** Перевод на момент добавления; `null`, если словарь статью не дал. */
  translation: string | null;
  /** Предложение, в котором встретилось слово. */
  context: string;
  sourceBookId: number;
  sourceChapterIndex: number;
  sourceOffset: number;
  /** Состояние изучения (`new` — до появления карточек на этапе 3). */
  status: string;
  createdAt: Date;
}

/** Ответ `POST /api/lexemes`: слово и признак «создано сейчас». */
export interface LexemeCreated {
  /** `true` — строка появилась (201), `false` — уже была (200). */
  created: boolean;
  item: Lexeme;
}

/** Лимит по умолчанию для `GET /api/lexemes`. */
const DEFAULT_LIMIT = 50;

/**
 * Словарь слов (`lexemes`).
 *
 * Владелец в приложении один, поэтому словарь не привязан к `userId` (как и
 * библиотека книг): слово, добавленное на телефоне, видно на ноутбуке.
 *
 * Все ручки — под JWT (см. контроллер). Ошибки — `{ code, message }`:
 * `book_not_found` (404 — книги нет или она удалена) и `lexeme_not_found`
 * (404 — слова нет или оно уже мягко удалено).
 *
 * Слово с переводом сразу получает карточки повторения: их создаёт
 * `CardsService.ensureForLexeme` (идемпотентно), вызываемый из этого сервиса,
 * а не из контроллера.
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

  /**
   * Добавляет слово из книги.
   *
   * Идемпотентно: то же слово из того же места (`sourceBookId + глава +
   * смещение + text`) второй раз не вставляется — возвращаем существующую
   * строку с `created: false` (HTTP 200). Мягко удалённую строку с тем же
   * ключом «оживляем», иначе упёрлись бы в уникальный индекс.
   */
  async create(dto: CreateLexemeDto): Promise<LexemeCreated> {
    await this.requireBook(dto.sourceBookId);

    const key = {
      text: dto.text,
      sourceBookId: dto.sourceBookId,
      sourceChapterIndex: dto.sourceChapterIndex,
      sourceOffset: dto.sourceOffset,
    };

    // withDeleted: мягко удалённая строка с тем же ключом тоже считается «уже есть».
    const existing = await this.lexemesRepo.findOne({ where: key, withDeleted: true });
    if (existing) {
      if (existing.deletedAt) {
        await this.lexemesRepo.restore(existing.id);
      }
      if (dto.translation && dto.translation !== existing.translation) {
        await this.lexemesRepo.update(existing.id, {
          translation: dto.translation,
          context: dto.context,
        });
        existing.translation = dto.translation;
        existing.context = dto.context;
      }
      // Перевод мог появиться позже первого сохранения слова — карточки
      // создаём тогда же (идемпотентно: уже существующие не трогаются).
      await this.ensureCards(existing);
      return { created: false, item: this.toLexeme({ ...existing, deletedAt: null }) };
    }

    const created = this.lexemesRepo.create({
      text: dto.text,
      translation: dto.translation?.trim() ? dto.translation : null,
      context: dto.context,
      sourceBookId: dto.sourceBookId,
      sourceChapterIndex: dto.sourceChapterIndex,
      sourceOffset: dto.sourceOffset,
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
      return { created: false, item: this.toLexeme(row) };
    }

    await this.ensureCards(saved);
    return { created: true, item: this.toLexeme(saved) };
  }

  /**
   * Словарь: свежие сверху, без мягко удалённых.
   *
   * `total` — сколько всего слов (для подписи «в словаре N слов»), `items` —
   * запрошенная порция.
   */
  async list(query: ListLexemesQueryDto): Promise<{ items: Lexeme[]; total: number }> {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const offset = query.offset ?? 0;

    const [rows, total] = await this.lexemesRepo.findAndCount({
      order: { createdAt: 'DESC', id: 'DESC' },
      take: limit,
      skip: offset,
    });

    return { items: rows.map((row) => this.toLexeme(row)), total };
  }

  /** Мягкое удаление: слово пропадает из списков, строка остаётся в БД. */
  async remove(id: number): Promise<{ ok: true }> {
    const row = await this.lexemesRepo.findOne({ where: { id } });
    if (!row) {
      throw new NotFoundException({ code: 'lexeme_not_found', message: 'Слова нет в словаре' });
    }

    await this.lexemesRepo.softDelete(row.id);
    this.logger.log(`Слово «${row.text}» убрано из словаря (#${row.id})`);
    return { ok: true };
  }

  // ───────────────────────── helpers ─────────────────────────

  /**
   * Карточки повторения — производные от лексемы (D20).
   *
   * Вызывается из сервиса, а не из контроллера: карточка должна появиться при
   * любом способе добавления слова (сейчас — читалка, дальше — ручной ввод).
   * Ошибка здесь не должна ломать сохранение слова: карточки добиваются
   * бэкфиллом при старте модуля карточек.
   */
  private async ensureCards(lexeme: LexemeEntity): Promise<void> {
    try {
      await this.cardsService.ensureForLexeme({
        id: lexeme.id,
        translation: lexeme.translation,
        createdAt: lexeme.createdAt,
      });
    } catch (e) {
      this.logger.warn(
        `Не удалось создать карточки для слова #${lexeme.id}: ${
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

  private toLexeme(row: LexemeEntity): Lexeme {
    return {
      id: row.id,
      text: row.text,
      translation: row.translation ?? null,
      context: row.context,
      sourceBookId: row.sourceBookId,
      sourceChapterIndex: row.sourceChapterIndex,
      sourceOffset: row.sourceOffset,
      status: row.status,
      createdAt: row.createdAt,
    };
  }
}
