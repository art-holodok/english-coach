import { promises as fs, createReadStream, ReadStream } from 'fs';
import { dirname, isAbsolute, join, resolve, sep } from 'path';

/**
 * Локальное хранилище файлов — резервный режим, когда S3 не настроен.
 *
 * Зачем: dev/e2e-стенд работает без MinIO (`S3_ENDPOINT`/`S3_BUCKET`/ключи пусты
 * в `apps/backend/.env`), и без этого режима `POST /api/files` падал `500`
 * (`No value provided for input HTTP label: Bucket`) — фото фона профиля темы
 * загрузить было нельзя. Прод всегда идёт через S3: как только все четыре
 * параметра заданы, работает прежняя ветка (`FileService.isS3Configured`).
 *
 * Раскладка на диске повторяет ключ объекта: `fileKey` → `<uploadsDir>/<fileKey>`.
 * Ключи генерируются как `[<S3_KEY_PREFIX>/]<hex>_<hex>.<ext>`, поэтому слэши
 * допустимы, но каждый сегмент проверяется на `..` и абсолютные пути.
 */

/**
 * Куда кладём локальные файлы.
 *
 * Приоритет: `UPLOADS_DIR` из окружения → папка `uploads/` рядом с файлом SQLite
 * (по умолчанию `apps/backend/data/uploads`, в докере — `/data/uploads`, тот же
 * том, что и база: бэкап и переезд одной папкой). Симметрично `BOOKS_DIR`
 * (`books/books.storage.ts`).
 */
export function uploadsDir(): string {
  const custom = (process.env.UPLOADS_DIR || '').trim();
  if (custom) return isAbsolute(custom) ? custom : resolve(custom);

  const dbPath = (process.env.DB_SQLITE_PATH || './data/database.sqlite').trim();
  return resolve(dirname(dbPath), 'uploads');
}

/** Каталог есть на диске (создаём при необходимости). */
export async function ensureUploadsDir(): Promise<string> {
  const dir = uploadsDir();
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Путь файла по ключу. Возвращает `null`, если ключ пытается выйти за пределы
 * `uploadsDir` (`../`, абсолютный путь) — такой ключ в локальном режиме невалиден.
 */
export function localFilePath(fileKey: string): string | null {
  const normalized = (fileKey || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter((part) => part && part !== '.');
  if (parts.length === 0) return null;
  if (parts.some((part) => part === '..')) return null;

  const dir = uploadsDir();
  const full = resolve(dir, ...parts);
  if (full !== dir && !full.startsWith(dir + sep)) return null;
  return full;
}

/** Сохраняет буфер на диск (промежуточные каталоги создаются). Возвращает размер в байтах. */
export async function saveLocalFile(fileKey: string, buffer: Buffer): Promise<number> {
  const target = localFilePath(fileKey);
  if (!target) {
    throw new Error(`Invalid local file key "${fileKey}"`);
  }
  await fs.mkdir(dirname(target), { recursive: true });
  await fs.writeFile(target, buffer);
  return buffer.byteLength;
}

/** Размер файла на диске или `undefined`, если файла нет. */
export async function localFileSize(fileKey: string): Promise<number | undefined> {
  const target = localFilePath(fileKey);
  if (!target) return undefined;
  try {
    const stat = await fs.stat(target);
    return stat.isFile() ? stat.size : undefined;
  } catch {
    return undefined;
  }
}

/** Поток чтения файла с диска или `null`, если файла нет. */
export async function createLocalReadStream(fileKey: string): Promise<ReadStream | null> {
  const target = localFilePath(fileKey);
  if (!target) return null;
  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }
  return createReadStream(target);
}

/** Удаляет файл, если он есть (отсутствие не считается ошибкой). */
export async function removeLocalFile(fileKey: string): Promise<void> {
  const target = localFilePath(fileKey);
  if (!target) return;
  try {
    await fs.unlink(target);
  } catch {
    // Файла нет — запись в БД всё равно удаляем (как в S3: deleteObject идемпотентен).
  }
}

/** Путь для логов/диагностики. */
export function localPathForLog(fileKey: string): string {
  return localFilePath(fileKey) ?? join(uploadsDir(), '<invalid>');
}
