import { promises as fs } from 'fs';
import { dirname, isAbsolute, join, resolve } from 'path';

/**
 * Куда кладём файлы книг.
 *
 * Приоритет: `BOOKS_DIR` из окружения → папка `books/` рядом с файлом SQLite
 * (в докере это `/data/books`, рядом с `tutor.sqlite`). Так книги попадают в
 * тот же том, что и база: бэкап и переезд — одной папкой.
 */
export function booksDir(): string {
  const custom = (process.env.BOOKS_DIR || '').trim();
  if (custom) return isAbsolute(custom) ? custom : resolve(custom);

  const dbPath = (process.env.DB_SQLITE_PATH || './data/database.sqlite').trim();
  return resolve(dirname(dbPath), 'books');
}

/** Имя файла книги на диске: `<id>.<ext>` — предсказуемо и без пользовательских имён. */
export function bookFileName(id: number, format: 'epub' | 'fb2'): string {
  return `${id}.${format}`;
}

/** Сохраняет файл книги на диск (папка создаётся при необходимости). */
export async function saveBookFile(fileName: string, buffer: Buffer): Promise<void> {
  const dir = booksDir();
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, fileName), buffer);
}

/** Удаляет файл книги, если он есть (ошибки не пробрасываем). */
export async function removeBookFile(fileName: string): Promise<void> {
  if (!fileName) return;
  try {
    await fs.unlink(join(booksDir(), fileName));
  } catch {
    // Файла нет — не страшно: запись в БД важнее.
  }
}
