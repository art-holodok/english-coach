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

const hourFormatter = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  hourCycle: 'h23',
  timeZone: TIME_ZONE,
});

/**
 * Час суток (0–23) в той же зоне, что и остальные даты (`TIME_ZONE`).
 *
 * Нужен приветствию по времени суток на главной. Считать «по часам браузера»
 * нельзя: сервер (UTC) и клиент (местное время) отрендерили бы разный текст и
 * гидрация разошлась бы. Поэтому значение приходит с сервера (в payload) и на
 * клиенте берётся оттуда же — см. `useState('today-hour')` на странице.
 */
export function hourOfDay(now: Date = new Date()): number {
  const hour = Number(hourFormatter.format(now));
  return Number.isFinite(hour) ? hour : 0;
}

const dateOnlyFormatter = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: TIME_ZONE,
});

/**
 * Календарная дата `YYYY-MM-DD` для момента — в той же зоне, что `formatDate`.
 *
 * `en-CA` даёт ровно `YYYY-MM-DD`, поэтому строка годится и для сравнения, и для
 * подписи. Нужна подписям «вчера/3 дня назад»: их нельзя считать от локальной
 * даты браузера — на сервере она другая и гидрация разойдётся.
 */
export function dateOnly(value: string | Date = new Date()): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? '' : dateOnlyFormatter.format(date);
}

/** Сколько календарных дней между двумя `YYYY-MM-DD` (`to − from`); `NaN` — не разобрали. */
export function daysBetween(from: string, to: string): number {
  const parse = (value: string) => {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return parts ? Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) : NaN;
  };
  const start = parse(from);
  const end = parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return NaN;
  return Math.round((end - start) / 86_400_000);
}

/** «2 дня назад» с согласованием числа и слова. */
function daysAgoLabel(days: number): string {
  const mod10 = days % 10;
  const mod100 = days % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? 'день'
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? 'дня'
        : 'дней';
  return `${days} ${word} назад`;
}

/**
 * Подпись недавнего момента: «Сегодня» / «Вчера» / «3 дня назад», дальше — дата.
 *
 * `today` — календарная дата с сервера (`useState` в payload): считаем разницу от
 * неё, а не от `new Date()` в браузере, иначе подпись на сервере и клиенте разная.
 */
export function relativeDayLabel(iso: string | null | undefined, today: string = dateOnly()): string {
  if (!iso) return '—';
  const diff = daysBetween(dateOnly(iso), today);
  if (!Number.isFinite(diff)) return formatDate(iso);
  if (diff <= 0) return 'Сегодня';
  if (diff === 1) return 'Вчера';
  if (diff < 7) return daysAgoLabel(diff);
  return formatDate(iso);
}
