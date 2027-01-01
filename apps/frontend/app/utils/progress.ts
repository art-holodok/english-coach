/**
 * Типы и подписи экрана «Прогресс» и мини-отработок (D29).
 *
 * Один источник форм ответов `/api/progress*` и `/api/drills*`: экран прогресса,
 * отработка и карточка «Дашборд» берут типы отсюда, а не описывают свои — иначе
 * клиент и сервер расходятся молча (как в `utils/chat.ts` и `utils/cards.ts`).
 *
 * Правило интерфейса (D29): статистика не «кричит». Проблемная тема помечается
 * нейтральным акцентом и словом «проблема», закрытая — галочкой; красных двоек
 * и оценок «плохо» здесь нет.
 */

import { pluralRu } from '~/utils/plural';

/* ───────────────────────── прогресс ───────────────────────── */

/** Тренд частоты ошибок по теме. */
export type ProgressTrend = 'up' | 'down' | 'flat';

/** Статус темы: проблема / улучшается / закрыто. */
export type TopicStatus = 'problem' | 'improving' | 'closed';

/**
 * Тема справочника (`GET /api/progress/topics`).
 *
 * Нужна там, где сервер отдаёт код темы, а владельцу нужны слова: журнал
 * ошибок, отработки и разбор продуктивного ответа (`/cards`, D26).
 */
export interface ErrorTopicRef {
  code: string;
  labelRu: string;
  weight: number;
  active: boolean;
}

/** Тема в фокусе (`GET /api/progress/focus`). */
export interface FocusTopic {
  code: string;
  labelRu: string;
  per100Words: number;
  trend: ProgressTrend;
  events: number;
  lastSeen: string | null;
}

/** Точка недельного графика. */
export interface WeeklyPoint {
  periodStart: string;
  per100Words: number;
  delta: number;
}

/**
 * Запись истории уровней (только дописывается сервером).
 *
 * Имя то же по форме, что `LevelHistoryEntry` в `utils/chat.ts`, но здесь оно
 * не экспортируется: два одинаковых имени ломают авто-импорт Nuxt (одно
 * «выигрывает» и предупреждение в сборке), а экрану прогресса история нужна
 * только для отображения.
 */
interface ProgressLevelHistoryEntry {
  level: string;
  confirmedAt: string;
  reason?: string;
  note?: string;
}

/** Сводка уровня: общая ступень, три навыка 0..100 и изменение за месяц. */
export interface ProgressLevel {
  overall: string | null;
  grammar: number;
  vocabulary: number;
  writing: number;
  history: ProgressLevelHistoryEntry[];
  change: { grammar: number | null; vocabulary: number | null; writing: number | null };
}

/** Строка списка тем (`GET /api/progress`). */
export interface ProgressTopic {
  code: string;
  labelRu: string;
  weight: number;
  events: number;
  confidentEvents: number;
  per100Words: number;
  currentPer100Words: number;
  previousPer100Words: number;
  trend: ProgressTrend;
  status: TopicStatus;
  lastSeen: string | null;
  closedAt: string | null;
  sparkline: number[];
}

/** Итоги за окно статистики. */
export interface ProgressTotals {
  events: number;
  sessions: number;
  words: number;
  /** Слов в словаре. */
  lexemes: number;
  /** Ошибок за неделю. */
  weekEvents: number;
}

/** Ответ `GET /api/progress`. */
export interface ProgressOverview {
  level: ProgressLevel;
  focus: FocusTopic[];
  weekly: WeeklyPoint[];
  totals: ProgressTotals;
  topics: ProgressTopic[];
  windowDays: number;
}

/** Событие журнала ошибок (`GET /api/progress/errors`). */
export interface ErrorEventItem {
  id: number;
  topic: string;
  topicLabelRu: string;
  excerpt: string;
  correction: string;
  confidence: number;
  source: string;
  sourceId: number;
  createdAt: string;
}

/** Ответ `GET /api/progress/errors`. */
export interface ErrorEventList {
  items: ErrorEventItem[];
  total: number;
  limit: number;
  offset: number;
}

/** Пустая витрина — значение по умолчанию для `useAsyncData`. */
export function emptyProgressOverview(): ProgressOverview {
  return {
    level: {
      overall: null,
      grammar: 0,
      vocabulary: 0,
      writing: 0,
      history: [],
      change: { grammar: null, vocabulary: null, writing: null },
    },
    focus: [],
    weekly: [],
    totals: { events: 0, sessions: 0, words: 0, lexemes: 0, weekEvents: 0 },
    topics: [],
    windowDays: 30,
  };
}

/* ───────────────────────── отработки ───────────────────────── */

/** Задание отработки (`GET /api/drills`) — без правильного ответа. */
export interface DrillTask {
  eventId: number | null;
  templateIndex: number | null;
  excerpt: string;
  source: 'event' | 'template';
}

/** Ответ `GET /api/drills`. */
export interface DrillTaskList {
  topic: { code: string; labelRu: string };
  tasks: DrillTask[];
}

/** Разбор одного задания (`POST /api/drills/attempt`). */
export interface DrillTaskResult {
  eventId: number | null;
  templateIndex: number | null;
  excerpt: string;
  correct: boolean;
  expected: string;
  yourAnswer: string;
}

/** Ответ `POST /api/drills/attempt`. */
export interface DrillAttemptResult {
  topic: { code: string; labelRu: string };
  results: DrillTaskResult[];
  score: number;
  correct: number;
  total: number;
  percent: number;
  success: boolean;
  closed: boolean;
}

/** Тело `POST /api/drills/attempt`. */
export interface DrillAnswerPayload {
  eventId: number | null;
  templateIndex: number | null;
  answer: string;
}

/* ───────────────────────── настройки ───────────────────────── */

/**
 * Ответ `GET /api/settings` в объёме, который нужен экранам прогресса и чата.
 *
 * Имя отличается от `AppSettings` в `utils/cards.ts` (там только `cards`) —
 * повторяющиеся имена в `utils/` Nuxt авто-импортирует с предупреждением, и
 * одно из них молча «проигрывает».
 */
export interface TutorSettings {
  cards: { newPerDay: number };
  chat: { coaching: boolean };
  drills: { last: Record<string, string> };
}

/* ───────────────────────── подписи и числа ───────────────────────── */

/** Подписи статусов темы — нейтральные, без оценок («провал», «плохо»). */
export const TOPIC_STATUS_LABELS: Record<TopicStatus, string> = {
  problem: 'проблема',
  improving: 'улучшается',
  closed: 'закрыто',
};

/** Иконка статуса: закрытая тема — галочка, остальные — нейтральные. */
export const TOPIC_STATUS_ICONS: Record<TopicStatus, string> = {
  problem: 'i-lucide-circle-dot',
  improving: 'i-lucide-trending-down',
  closed: 'i-lucide-circle-check',
};

/** Источники события — как на экране («занятие», а не `chat`). */
export const ERROR_SOURCE_LABELS: Record<string, string> = {
  chat: 'занятие',
  review: 'повторение',
  essay: 'сочинение',
  drill: 'отработка',
};

/** Подпись источника события. */
export function sourceLabel(source: string): string {
  return ERROR_SOURCE_LABELS[source] ?? source;
}

/** Число «на 100 слов» по-русски: один знак после запятой («4,1»). */
export function formatPer100(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0';
  return value.toFixed(1).replace('.', ',');
}

/**
 * Число ошибок на 100 слов словами: «2,3 ошибки на 100 слов».
 *
 * Дробное число в русском требует родительного единственного («1,5 ошибки»,
 * «2,3 ошибки»), а не формы по последней цифре; целое — по обычному правилу.
 */
export function per100ErrorsLabel(value: number | null | undefined): string {
  const v = Number.isFinite(value) ? (value as number) : 0;
  if (v === 0) return '0 ошибок на 100 слов';
  const abs = Math.abs(v);
  const word = Number.isInteger(v)
    ? pluralRu(v, 'ошибка', 'ошибки', 'ошибок')
    : 'ошибки';
  return `${formatPer100(abs)} ${word} на 100 слов`;
}

/** Изменение в процентах между двумя частотами; `null` — сравнивать не с чем. */
export function changePercent(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/**
 * Строка недели для сводки: «артикли: 4,1 → 2,3 на 100 слов».
 * `null` — темы в фокусе нет (или у неё не с чем сравнивать).
 */
export function weeklyFocusLine(topic: ProgressTopic | undefined): string | null {
  if (!topic) return null;
  return `${topic.labelRu.toLowerCase()}: ${formatPer100(topic.previousPer100Words)} → ${formatPer100(
    topic.currentPer100Words,
  )} на 100 слов`;
}

/** Подпись тренда: «реже на 40%» / «чаще на 12%» / «без изменений». */
export function trendLabel(topic: ProgressTopic): string {
  const percent = changePercent(topic.currentPer100Words, topic.previousPer100Words);
  if (percent === null) return 'мало данных';
  if (topic.trend === 'flat' || percent === 0) return 'без изменений';
  return topic.trend === 'down'
    ? `реже на ${Math.abs(percent)}%`
    : `чаще на ${Math.abs(percent)}%`;
}

/** Иконка тренда (стрелка вниз = ошибок стало меньше, это хорошо). */
export function trendIcon(trend: ProgressTrend): string {
  if (trend === 'down') return 'i-lucide-arrow-down-right';
  if (trend === 'up') return 'i-lucide-arrow-up-right';
  return 'i-lucide-minus';
}

/** Цвет бейджа статуса: проблемная тема — акцент, закрытая — успех. */
export function statusColor(status: TopicStatus): 'primary' | 'neutral' | 'success' {
  if (status === 'closed') return 'success';
  if (status === 'problem') return 'primary';
  return 'neutral';
}

/**
 * Точки для спарклайна в координатах `viewBox`.
 *
 * Ряд из восьми недель: нормализуем по максимуму, чтобы форма читалась и при
 * маленьких числах; «ноль» остаётся на нижней линии, а не пропадает.
 */
export function sparklinePoints(
  values: number[],
  width = 120,
  height = 24,
): string {
  if (values.length === 0) return '';
  const max = Math.max(...values, 0.0001);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  return values
    .map((value, index) => {
      const x = Math.round(index * step * 10) / 10;
      const y = Math.round((height - (Math.max(0, value) / max) * height) * 10) / 10;
      return `${x},${y}`;
    })
    .join(' ');
}

/** Ключ задания для формы ответа: `e12` (событие) или `t1` (шаблон). */
export function drillTaskKey(task: DrillTask): string {
  return task.eventId ? `e${task.eventId}` : `t${task.templateIndex}`;
}

/** Итог отработки словами: «4 из 5 — тема идёт на поправку». */
export function drillVerdict(result: Pick<DrillAttemptResult, 'correct' | 'total' | 'closed'>): string {
  const counts = `${result.correct} из ${result.total}`;
  if (result.closed) return `${counts} — тема закрыта`;
  if (result.correct >= Math.ceil(result.total * 0.8)) return `${counts} — тема идёт на поправку`;
  return `${counts} — пока рано закрывать, тема остаётся в фокусе`;
}

/** Сколько дней назад — для фильтра периода в детали темы. */
export const PERIOD_OPTIONS = [
  { label: 'Неделя', value: '7' },
  { label: 'Месяц', value: '30' },
  { label: 'Всё время', value: 'all' },
] as const;

/** `sinceDays` для API по выбранному периоду; `null` — «всё время». */
export function periodToSinceDays(period: string): number | null {
  const days = Number(period);
  return Number.isFinite(days) && days > 0 ? days : null;
}
