/**
 * Главная «Сегодня» (`/`): подписи, числа и формулировки.
 *
 * Один источник текста для блоков `components/today/*`: приветствие по времени
 * суток, согласование числа со словом «слово», метка «слово/фраза», подсветка
 * слова в контексте, нормировка полосок «что подтянуть». В шаблонах эти строки
 * не собираются — иначе две части одного экрана быстро начнут говорить разное.
 *
 * Данные здесь не запрашиваются: экран берёт их через `useAsyncData`
 * (`components/today/Dashboard.vue`), а утилиты только превращают ответы API
 * в человеческий текст.
 */
import type { FocusTopic, ProgressTopic } from '~/utils/progress';
import { formatPer100 } from '~/utils/progress';

/* ───────────────────────── приветствие ───────────────────────── */

/**
 * Приветствие по часу суток (0–23). Час приходит с сервера (payload SSR),
 * поэтому SSR и браузер получают один и тот же текст — без hydration mismatch.
 *
 * Три варианта, как в макете: до 12 — утро, до 18 — день, дальше — вечер.
 */
export function greetingByHour(hour: number): string {
  if (!Number.isFinite(hour) || hour < 12) return 'Доброе утро';
  if (hour < 18) return 'Добрый день';
  return 'Добрый вечер';
}

/**
 * Имя для приветствия: логин с заглавной буквы («alex» → «Alex»).
 *
 * Пустая строка означает «имени нет» — тогда приветствие остаётся без обращения
 * («Доброе утро»), а не «, гость».
 */
export function displayName(login: string | null | undefined): string {
  const value = (login ?? '').trim();
  if (!value) return '';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/* ───────────────────────── числа словами ───────────────────────── */

/**
 * Русское согласование числа с существительным: 1 → `one`, 2–4 → `few`, 5+ → `many`.
 *
 * Одно правило на все счётчики экрана: «1 слово / 2 слова / 5 слов» и
 * «1 ошибка / 2 ошибки / 5 ошибок» считаются одинаково, чтобы формы не разъехались.
 */
function pluralRu(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** Согласование «слово / слова / слов» с числом. */
export function wordsWord(count: number): string {
  return pluralRu(count, 'слово', 'слова', 'слов');
}

/** «24 слова», «1 слово», «5 слов» — подпись со согласованным числом. */
export function wordsLabel(count: number): string {
  return `${Math.trunc(count)} ${wordsWord(count)}`;
}

/** Согласование «ошибка / ошибки / ошибок» с числом. */
export function errorsWord(count: number): string {
  return pluralRu(count, 'ошибка', 'ошибки', 'ошибок');
}

/** «1 ошибка», «3 ошибки», «12 ошибок» — число ошибок по теме. */
export function errorsLabel(count: number): string {
  return `${Math.trunc(count)} ${errorsWord(count)}`;
}

/* ───────────────────────── «слово дня» ───────────────────────── */

/**
 * Метка части речи для слова дня: «фраза», если в тексте есть пробел, иначе
 * «слово». Части речи в данных нет — выдумывать «фразовый глагол» нельзя.
 */
export function wordKind(text: string): 'фраза' | 'слово' {
  return /\s/.test((text ?? '').trim()) ? 'фраза' : 'слово';
}

/** Контекст, разбитый по первому вхождению слова (подсветка без `v-html`). */
export interface HighlightedContext {
  before: string;
  /** Само вхождение — его и подсвечиваем. */
  match: string;
  after: string;
}

/**
 * Находит первое (регистронезависимое) вхождение слова в предложении.
 *
 * `null` — вхождения нет (перевод правили, слово встречается в другой форме):
 * тогда контекст показывается как есть, без подсветки. Шаблон собирается не
 * регуляркой, а `indexOf` — в словах бывают `(`, `?` и прочие спецсимволы.
 */
export function highlightWord(context: string, word: string): HighlightedContext | null {
  const text = context ?? '';
  const target = (word ?? '').trim();
  if (!text || !target) return null;

  const index = text.toLowerCase().indexOf(target.toLowerCase());
  if (index < 0) return null;

  return {
    before: text.slice(0, index),
    match: text.slice(index, index + target.length),
    after: text.slice(index + target.length),
  };
}

/* ───────────────────────── «что подтянуть» ───────────────────────── */

/** Сколько строк «что подтянуть» показывает главная (как в макете). */
export const WEAK_SPOTS_COUNT = 3;

/**
 * Строка витрины «Что подтянуть»: тема, число ошибок и частота.
 *
 * Один тип на два источника (`topics` окна и `focus` как фолбэк): компоненту не
 * нужно знать, откуда пришла строка, а сортировка и подписи остаются общими.
 */
export interface WeakSpot {
  code: string;
  labelRu: string;
  /** Число ошибок по теме за окно статистики. */
  events: number;
  /** Ошибок на 100 слов — частота, по которой считается полоска. */
  per100Words: number;
}

/** Худшие первыми: больше ошибок, при равенстве — выше частота на 100 слов. */
function byWorstFirst(a: WeakSpot, b: WeakSpot): number {
  return b.events - a.events || b.per100Words - a.per100Words;
}

/** Отбираем только поля строки: у `ProgressTopic` их больше, чем нужно витрине. */
function toWeakSpot(topic: WeakSpot): WeakSpot {
  return {
    code: topic.code,
    labelRu: topic.labelRu,
    events: topic.events,
    per100Words: topic.per100Words,
  };
}

/**
 * Темы для блока «Что подтянуть»: до трёх самых частых ошибок.
 *
 * Источник — `topics[]` из `GET /api/progress` (все темы окна), а не `focus[]`:
 * фокус по правилу D29 содержит не больше двух тем для отработок, и витрина на
 * нём показывала две строки с прочерком вместо третьей ошибки. Закрытые темы и
 * темы без ошибок в витрину не попадают — это не «что подтянуть».
 *
 * `focus` — фолбэк для старых ответов/кэшей, где `topics` ещё нет: если после
 * фильтра пусто, но фокус не пуст, показываем его, чтобы блок не опустел.
 */
export function topWeakSpots(
  topics: ProgressTopic[] | undefined,
  focus: FocusTopic[] | undefined,
): WeakSpot[] {
  const fromTopics = (topics ?? [])
    .filter((topic) => topic.status !== 'closed' && topic.events > 0)
    .sort(byWorstFirst)
    .slice(0, WEAK_SPOTS_COUNT)
    .map(toWeakSpot);

  if (fromTopics.length > 0) return fromTopics;

  // `[...]` — не сортируем массив родителя на месте.
  return [...(focus ?? [])].sort(byWorstFirst).slice(0, WEAK_SPOTS_COUNT).map(toWeakSpot);
}

/**
 * Подпись метрики: «4,1 / 100 слов».
 *
 * Знаменателя «доля ошибок» в данных нет, поэтому проценты не показываем —
 * частота на 100 слов честнее и не требует выдуманной базы.
 */
export function per100Label(value: number): string {
  // Ноль показываем одним символом: «0,0 / 100 слов» — лишний шум, а строка
  // «данных нет» уже сказана прочерком в пустом состоянии.
  if (!Number.isFinite(value) || value <= 0) return '0';
  return `${formatPer100(value)} / 100 слов`;
}

/**
 * Ширина полоски в процентах: нормируем к максимуму из показанных тем.
 *
 * Иначе при частотах 4,1 / 2,3 / 1,0 полоски были бы почти невидимы. Максимум
 * из трёх (а не из 100) даёт читаемую форму и не врёт: числа подписаны рядом.
 * Ноль остаётся нулём — полоска не «притворяется» ненулевой.
 */
export function barWidth(value: number, max: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0%';
  const top = Number.isFinite(max) && max > 0 ? max : value;
  return `${Math.round((value / top) * 100)}%`;
}
