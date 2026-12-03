/**
 * Общие типы парсеров книг (EPUB/FB2).
 *
 * Парсеры — чистые функции: получают буфер файла, возвращают нормализованные
 * главы. Никакого доступа к БД и диску внутри: сохранение — дело `BooksService`.
 */
export type BookFormat = 'epub' | 'fb2';

/** Готовая глава: заголовок, санитизированный HTML и длина текста в символах. */
export interface ParsedChapter {
  title: string;
  html: string;
  /** Длина текста (без тегов) — база для процента и восстановления позиции. */
  length: number;
}

/** Результат разбора файла книги. */
export interface ParsedBook {
  title: string;
  author: string;
  format: BookFormat;
  chapters: ParsedChapter[];
}

/**
 * Ошибка разбора файла книги.
 *
 * `code` уезжает на фронтенд вместе с сообщением (`{ code, message }`), чтобы
 * интерфейс мог показать человеческий текст, не разбирая строки целиком.
 */
export class BookParseError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BookParseError';
  }
}
