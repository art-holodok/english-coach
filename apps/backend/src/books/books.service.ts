import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BookEntity } from './entities/book.entity';
import { BookChapterEntity } from './entities/book-chapter.entity';
import { ReadingProgressEntity } from './entities/reading-progress.entity';
import { ReadingEventEntity } from './entities/reading-event.entity';
import { UpdateProgressDto } from './dto/update-progress.dto';
import { BookParseError, type BookFormat, type ParsedBook } from './parsing/types';
import { parseEpub } from './parsing/epub.parser';
import { parseFb2 } from './parsing/fb2.parser';
import { bookFileName, removeBookFile, saveBookFile } from './books.storage';

/** Максимальный размер загружаемого файла книги — 25 МБ. */
export const MAX_BOOK_BYTES = 25 * 1024 * 1024;

/** Что приходит из контроллера (часть `Express.Multer.File`, которая нам нужна). */
export interface UploadedBookFile {
  buffer: Buffer;
  originalname: string;
  size: number;
  mimetype?: string;
}

/** Элемент списка библиотеки. */
export interface BookListItem {
  id: number;
  title: string;
  author: string;
  format: BookFormat;
  /** Число глав. */
  chapters: number;
  /** Прочитано, проценты 0–100. */
  percent: number;
  /** Текущая глава (для кнопки «Продолжить»). */
  chapterIndex: number;
  createdAt: Date;
  /** Последнее чтение (прогресс), иначе дата загрузки. */
  updatedAt: Date;
}

/** Оглавление: только номера и заголовки, без тела глав. */
export interface BookChapterRef {
  index: number;
  title: string;
}

/** Ответ `GET /api/books/:id` — метаданные + оглавление + прогресс. */
export interface BookDetail {
  id: number;
  title: string;
  author: string;
  format: BookFormat;
  size: number;
  chapters: BookChapterRef[];
  progress: ReadingProgress;
  createdAt: Date;
  updatedAt: Date;
}

/** Позиция чтения. */
export interface ReadingProgress {
  chapterIndex: number;
  charOffset: number;
  percent: number;
  updatedAt: Date | null;
}

/** Расширение файла в нижнем регистре (без точки) или пустая строка. */
function extensionOf(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(fileName || '');
  return match ? match[1].toLowerCase() : '';
}

/**
 * Определяет формат книги.
 *
 * Расширение — основной признак: `.txt`/`.pdf` отклоняем сразу, даже если внутри
 * окажется XML. Если расширения нет, смотрим содержимое (zip → EPUB,
 * `<FictionBook` → FB2).
 */
function detectFormat(fileName: string, buffer: Buffer): BookFormat {
  const ext = extensionOf(fileName);
  if (ext === 'epub' || ext === 'fb2') return ext;
  if (ext) {
    throw new BookParseError(
      'unsupported_format',
      `Формат «${ext}» не поддерживается — загрузите EPUB или FB2`,
    );
  }

  if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03) return 'epub';
  const head = buffer.subarray(0, 4096).toString('latin1');
  if (/<FictionBook/i.test(head)) return 'fb2';

  throw new BookParseError('unsupported_format', 'Поддерживаются только файлы EPUB и FB2');
}

/** Разбор файла книги выбранным парсером. */
function parseBook(format: BookFormat, buffer: Buffer): ParsedBook {
  return format === 'epub' ? parseEpub(buffer) : parseFb2(buffer);
}

/**
 * Библиотека книг: загрузка (EPUB/FB2), хранение глав, прогресс чтения.
 *
 * Файл книги лежит на диске (`books.storage.ts`), в БД — метаданные, главы и
 * одна запись прогресса на книгу. Владелец в приложении один, поэтому прогресс
 * не привязан к пользователю: с телефона и с ноутбука читается одна позиция.
 */
@Injectable()
export class BooksService {
  private readonly logger = new Logger(BooksService.name);

  constructor(
    @InjectRepository(BookEntity)
    private readonly booksRepo: Repository<BookEntity>,
    @InjectRepository(BookChapterEntity)
    private readonly chaptersRepo: Repository<BookChapterEntity>,
    @InjectRepository(ReadingProgressEntity)
    private readonly progressRepo: Repository<ReadingProgressEntity>,
    @InjectRepository(ReadingEventEntity)
    private readonly eventsRepo: Repository<ReadingEventEntity>,
  ) {}

  /**
   * Загружает книгу: разбор → записи в БД → файл на диск.
   *
   * Порядок важен: сначала разбор (битый файл не оставляет мусора), затем БД,
   * затем диск. Если запись файла сорвалась — записи откатываем, чтобы в
   * библиотеке не появилась книга без файла.
   */
  async importBook(file: UploadedBookFile): Promise<BookListItem> {
    if (!file?.buffer?.length) {
      throw new BadRequestException({
        code: 'no_file',
        message: 'Файл не получен: ожидается multipart-поле «file»',
      });
    }

    if (file.size > MAX_BOOK_BYTES) {
      throw new PayloadTooLargeException({
        code: 'file_too_large',
        message: 'Файл больше 25 МБ — такую книгу читалка не примет',
      });
    }

    let format: BookFormat;
    let parsed: ParsedBook;
    try {
      format = detectFormat(file.originalname, file.buffer);
      parsed = parseBook(format, file.buffer);
    } catch (error) {
      if (error instanceof BookParseError) {
        throw new BadRequestException({ code: error.code, message: error.message });
      }
      this.logger.warn(`Разбор книги не удался: ${error instanceof Error ? error.message : error}`);
      throw new BadRequestException({
        code: 'parse_failed',
        message: 'Не удалось прочитать файл книги',
      });
    }

    const fallbackTitle = (file.originalname || '').replace(/\.[a-z0-9]+$/i, '').trim();
    const title = (parsed.title || '').trim() || fallbackTitle || 'Без названия';

    const book = await this.booksRepo.save(
      this.booksRepo.create({
        title: title.slice(0, 500),
        author: (parsed.author || '').slice(0, 500),
        format,
        fileSize: file.size || file.buffer.byteLength,
        chapterCount: parsed.chapters.length,
        fileName: '',
      }),
    );

    try {
      await this.chaptersRepo.insert(
        parsed.chapters.map((chapter, index) => ({
          bookId: book.id,
          index,
          title: (chapter.title || '').slice(0, 500),
          html: chapter.html,
          length: chapter.length,
        })),
      );

      const fileName = bookFileName(book.id, format);
      await saveBookFile(fileName, file.buffer);
      await this.booksRepo.update(book.id, { fileName });
      book.fileName = fileName;
    } catch (error) {
      this.logger.error(
        `Не удалось сохранить книгу #${book.id}: ${error instanceof Error ? error.message : error}`,
      );
      await this.rollbackBook(book.id);
      throw new InternalServerErrorException({
        code: 'save_failed',
        message: 'Не удалось сохранить книгу, попробуйте ещё раз',
      });
    }

    return this.toListItem(book, null);
  }

  /** Библиотека: все книги с процентом прочитанного (новые — сверху). */
  async list(): Promise<{ items: BookListItem[] }> {
    const books = await this.booksRepo.find({ order: { createdAt: 'DESC' } });
    const progressRows = await this.progressRepo.find();
    const progressByBook = new Map(progressRows.map((row) => [row.bookId, row]));

    return {
      items: books.map((book) => this.toListItem(book, progressByBook.get(book.id) ?? null)),
    };
  }

  /** Метаданные книги + оглавление + текущий прогресс. */
  async getDetail(id: number): Promise<BookDetail> {
    const book = await this.requireBook(id);
    const chapters = await this.chaptersRepo.find({
      where: { bookId: book.id },
      select: { index: true, title: true },
      order: { index: 'ASC' },
    });
    const progress = await this.getProgressRow(book.id);

    return {
      id: book.id,
      title: book.title,
      author: book.author,
      format: book.format,
      size: book.fileSize,
      chapters: chapters.map((chapter) => ({ index: chapter.index, title: chapter.title })),
      progress: this.toProgress(progress),
      createdAt: book.createdAt,
      updatedAt: progress?.updatedAt ?? book.updatedAt,
    };
  }

  /** Одна глава: тело отдаётся только здесь (книгу целиком не отправляем). */
  async getChapter(bookId: number, index: number) {
    const book = await this.requireBook(bookId);
    const chapter = await this.chaptersRepo.findOne({
      where: { bookId: book.id, index },
    });

    if (!chapter) {
      throw new NotFoundException({
        code: 'chapter_not_found',
        message: `В книге нет главы ${index + 1}`,
      });
    }

    return {
      index: chapter.index,
      title: chapter.title,
      html: chapter.html,
      /** Длина текста в символах — по ней читалка считает позицию и процент. */
      length: chapter.length,
      total: book.chapterCount,
    };
  }

  /** Текущий прогресс чтения (если книги ещё не открывали — нули). */
  async getProgress(id: number): Promise<ReadingProgress> {
    const book = await this.requireBook(id);
    return this.toProgress(await this.getProgressRow(book.id));
  }

  /**
   * Сохраняет позицию чтения. Одна запись на книгу: с двух устройств
   * обновляется одна и та же строка, поэтому «продолжить» открывает последнюю
   * позицию, а не две разные.
   *
   * **Дочитанная глава (этап 9).** `reading_progress` перезаписывается, поэтому
   * историю переходов хранит журнал `reading_events`: если `chapterIndex` ушёл
   * **вперёд**, пишем событие (его и считает «План» как модуль `reading`).
   * Скролл внутри главы, повторное сохранение того же `chapterIndex` и возврат
   * назад — не события: баллы не плодятся от перелистывания туда-сюда и
   * перезагрузок читалки. Пишет только сервер — клиент ничего не отмечает сам.
   */
  async saveProgress(id: number, dto: UpdateProgressDto): Promise<ReadingProgress> {
    const book = await this.requireBook(id);
    const lastIndex = Math.max(0, book.chapterCount - 1);
    const chapterIndex = Math.min(Math.max(0, dto.chapterIndex), lastIndex);
    const percent = Math.min(100, Math.max(0, dto.percent));

    const existing = await this.progressRepo.findOne({ where: { bookId: book.id } });
    // Где были до этого сохранения: у книги без записи прогресса — глава 0.
    const previousChapterIndex = existing?.chapterIndex ?? 0;

    try {
      if (existing) {
        await this.progressRepo.update(existing.id, {
          chapterIndex,
          charOffset: dto.charOffset,
          percent,
        });
      } else {
        await this.progressRepo.insert({
          bookId: book.id,
          chapterIndex,
          charOffset: dto.charOffset,
          percent,
        });
      }
    } catch (error) {
      // Гонка двух устройств: оба вставили первую запись. Вторая попытка — update.
      const row = await this.progressRepo.findOne({ where: { bookId: book.id } });
      if (!row) throw error;
      await this.progressRepo.update(row.id, { chapterIndex, charOffset: dto.charOffset, percent });
    }

    if (chapterIndex > previousChapterIndex) {
      await this.recordChapterRead(book.id, chapterIndex);
    }

    return this.toProgress(await this.getProgressRow(book.id));
  }

  /**
   * Записывает событие «дочитана глава» в журнал `reading_events`.
   *
   * Ошибка журнала не должна ломать сохранение позиции: прогресс чтения —
   * основная функция читалки, а событие — метрика «Плана» (тот же принцип,
   * что у замера времени на клиенте). Поэтому только предупреждение в лог.
   */
  private async recordChapterRead(bookId: number, chapterIndex: number): Promise<void> {
    try {
      await this.eventsRepo.insert({ bookId, chapterIndex });
    } catch (error) {
      this.logger.warn(
        `Не удалось записать событие чтения (книга #${bookId}, глава ${chapterIndex}): ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /**
   * Мягкое удаление: книга исчезает из библиотеки, главы и файл на диске
   * остаются (случайное удаление не убивает прогресс и текст).
   */
  async remove(id: number): Promise<{ ok: true }> {
    const book = await this.requireBook(id);
    await this.booksRepo.softDelete(book.id);
    return { ok: true };
  }

  // ───────────────────────── helpers ─────────────────────────

  /** Книга по id или 404 (удалённые книги TypeORM отсекает сам). */
  private async requireBook(id: number): Promise<BookEntity> {
    const book = Number.isFinite(id) ? await this.booksRepo.findOne({ where: { id } }) : null;
    if (!book) {
      throw new NotFoundException({ code: 'book_not_found', message: 'Книга не найдена' });
    }
    return book;
  }

  private getProgressRow(bookId: number): Promise<ReadingProgressEntity | null> {
    return this.progressRepo.findOne({ where: { bookId } });
  }

  private toProgress(row: ReadingProgressEntity | null): ReadingProgress {
    return {
      chapterIndex: row?.chapterIndex ?? 0,
      charOffset: row?.charOffset ?? 0,
      percent: row?.percent ?? 0,
      updatedAt: row?.updatedAt ?? null,
    };
  }

  private toListItem(book: BookEntity, progress: ReadingProgressEntity | null): BookListItem {
    return {
      id: book.id,
      title: book.title,
      author: book.author,
      format: book.format,
      chapters: book.chapterCount,
      percent: Math.round((progress?.percent ?? 0) * 10) / 10,
      chapterIndex: progress?.chapterIndex ?? 0,
      createdAt: book.createdAt,
      updatedAt: progress?.updatedAt ?? book.updatedAt,
    };
  }

  /** Откат неудачной загрузки: сначала главы, потом книга и файл. */
  private async rollbackBook(bookId: number): Promise<void> {
    try {
      await this.chaptersRepo.delete({ bookId });
      await this.booksRepo.delete(bookId);
      await removeBookFile(bookFileName(bookId, 'epub'));
      await removeBookFile(bookFileName(bookId, 'fb2'));
    } catch (error) {
      this.logger.warn(
        `Не удалось откатить книгу #${bookId}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}
