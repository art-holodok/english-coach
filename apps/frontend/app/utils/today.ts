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
import type { FocusTopic } from '~/utils/progress';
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

/** Согласование «слово / слова / слов» с числом. */
export function wordsWord(count: number): string {
  const abs = Math.abs(Math.trunc(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return 'слово';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'слова';
  return 'слов';
}

/** «24 слова», «1 слово», «5 слов» — подпись со согласованным числом. */
export function wordsLabel(count: number): string {
  return `${Math.trunc(count)} ${wordsWord(count)}`;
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
 * Темы для блока «Что подтянуть»: худшие первыми, не больше трёх.
 *
 * Сортируем по частоте ошибок (`per100Words`), а не по порядку ответа API:
 * в фокусе могут быть и «улучшающиеся» темы, и на главной нужен именно худший
 * случай, а не самая свежая запись журнала.
 */
export function weakSpots(focus: FocusTopic[] | undefined): FocusTopic[] {
  return [...(focus ?? [])]
    .sort((a, b) => b.per100Words - a.per100Words)
    .slice(0, WEAK_SPOTS_COUNT);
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
