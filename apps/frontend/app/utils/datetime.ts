/**
 * Форматирование дат — детерминированное, с явной таймзоной.
 *
 * Зачем не `new Date(iso).toLocaleDateString('ru-RU')`:
 * сервер (Nuxt SSR, Node) и браузер могут жить в разных часовых поясах
 * (у нас сервер — UTC, пользователь — местное время). Тогда один и тот же
 * ISO-момент превращается в разные строки, и гидрация ругается
 * «Hydration completed but contains mismatches», а интерфейс мигает.
 *
 * Поэтому: одна таймзона для всех, явно указанная. Меняется в одном месте.
 */
const TIME_ZONE = 'Europe/Moscow';

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: TIME_ZONE,
});

const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: TIME_ZONE,
});

const weekdayFormatter = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'short',
  timeZone: 'UTC',
});

/**
 * Короткий день недели по календарной дате `YYYY-MM-DD` (например, «Пн»).
 *
 * Даты из API вида `YYYY-MM-DD` — это день, а не момент времени, поэтому
 * разбираем их в UTC: иначе на сервере (UTC) и в браузере (местное время)
 * день недели съедет на соседний и гидрация разойдётся.
 */
export function formatWeekdayShort(dateOnly: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOnly);
  if (!parts) return dateOnly;
  const date = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])));
  const label = weekdayFormatter.format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : dateFormatter.format(d);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : dateTimeFormatter.format(d);
}
