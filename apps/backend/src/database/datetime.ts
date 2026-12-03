/**
 * Даты в колонках `datetime` SQLite: разбор и форматирование.
 *
 * TypeORM пишет `datetime` строкой в **локальной зоне сервера**
 * (`YYYY-MM-DD HH:MM:SS.mmm`). Поэтому:
 *  - `new Date(str.replace(' ', 'T'))` восстанавливает тот же момент (без сдвига);
 *  - сравнения в SQL (`due_at <= :now`) — сравнение строк, и миллисекунды важны:
 *    без них карточка, назначенная на «сейчас + 0.054 с», считалась бы ещё не
 *    наступившей.
 *
 * Один источник для всех сервисов (карточки, словарь), чтобы «сегодня» и «due»
 * считались одинаково.
 */

/** Дата из SQLite-строки (`YYYY-MM-DD HH:MM:SS`, локальная зона сервера). */
export function parseDbDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  return new Date(String(value).replace(' ', 'T'));
}

/** Дата → строка в формате колонок `datetime` SQLite (локальная зона, с мс). */
export function toSqlDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const millis = String(date.getMilliseconds()).padStart(3, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${millis}`
  );
}
