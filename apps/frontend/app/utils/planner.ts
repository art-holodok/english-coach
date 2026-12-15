/**
 * «План» (этап 8.1): типы ответа API и маленькие чистые помощники экрана.
 *
 * Один файл на все места: страница `/plan`, недельный график
 * (`components/plan/WeekIntensity.vue`), форма цели
 * (`components/plan/GoalForm.vue`) и композабл замера времени
 * (`composables/useActivityTime.ts`). Если тип описывать в компоненте, второе
 * место молча разойдётся с первым.
 *
 * Контракт — `GET /api/planner/stats` (`apps/backend/src/planner/planner.service.ts`):
 *   `today` — сегодняшний день против цели (`goalIntensity` = 0 — цель не задана);
 *   `goal` — цель (`dailyIntensity` + доли `mix`);
 *   `days` — ровно 7 дней по возрастанию даты (пустые дни — нули, а не пропуск);
 *   `streak` — дни подряд с интенсивностью > 0 (пустой сегодняшний день серию
 *   вчера не рвёт); `daysWithoutStudy` — полных дней без активности; `opens` —
 *   счётчик открытий приложения (D25) отдельной строкой.
 *
 * Даты — `YYYY-MM-DD` в зоне сервера: это календарные дни, а не моменты
 * времени, поэтому сравнивать и подписывать их надо как дни (`utils/datetime.ts`).
 */

/** Модули, по которым считается активность (фиксированный список сервера). */
export type PlannerModule = 'cards' | 'exercises' | 'essays' | 'chat' | 'drills';

/** Все модули — тот же порядок, что в API. */
export const PLANNER_MODULES: PlannerModule[] = ['cards', 'exercises', 'essays', 'chat', 'drills'];

/** Модули, между которыми делится целевой микс (без отработок). */
export type PlannerMixModule = 'cards' | 'exercises' | 'essays' | 'chat';

/** Порядок модулей микса — он же порядок полей в форме цели. */
export const PLANNER_MIX_MODULES: PlannerMixModule[] = ['cards', 'exercises', 'essays', 'chat'];

/** Короткие подписи модулей для микса и легенды. */
export const PLANNER_MIX_LABELS: Record<PlannerMixModule, string> = {
  cards: 'Карточки',
  exercises: 'Упражнения',
  essays: 'Сочинения',
  chat: 'Занятия',
};

/** Границы дневной цели — те же, что в DTO сервера (`update-goal.dto.ts`). */
export const PLANNER_DAILY_INTENSITY_MIN = 0;
export const PLANNER_DAILY_INTENSITY_MAX = 500;

/** Доли разделов в цели, проценты (в сумме 0 или 100). */
export type PlannerMix = Record<PlannerMixModule, number>;

/** Цель «Плана»: `dailyIntensity` = 0 — цель не задана. */
export interface PlannerGoal {
  dailyIntensity: number;
  mix: PlannerMix;
}

/** Один день недели: интенсивность, время и разрез интенсивности по модулям. */
export interface PlannerDay {
  /** Календарный день сервера `YYYY-MM-DD`. */
  date: string;
  /** Баллы интенсивности за день. */
  intensity: number;
  /** Секунды активного времени за день. */
  seconds: number;
  /** Интенсивность по модулям (из неё считается фактический микс недели). */
  byModule: Record<PlannerModule, number>;
}

/** Сегодняшний день: факт против цели. */
export interface PlannerToday {
  date: string;
  intensity: number;
  seconds: number;
  /** Дневная цель по интенсивности (`0` — не задана). */
  goalIntensity: number;
}

/** Счётчик открытий приложения (D25) — отдельной строкой итогов. */
export interface PlannerOpens {
  week: number;
  today: number;
  streak: number;
}

/** Ответ `GET /api/planner/stats`. */
export interface PlannerStats {
  today: PlannerToday;
  goal: PlannerGoal;
  /** Ровно 7 дней по возрастанию даты (пустые — нули). */
  days: PlannerDay[];
  streak: number;
  daysWithoutStudy: number;
  opens: PlannerOpens;
}

/** Цель «не задана»: ноль баллов и нулевой микс. */
export function emptyPlannerGoal(): PlannerGoal {
  return { dailyIntensity: 0, mix: { cards: 0, exercises: 0, essays: 0, chat: 0 } };
}

/** Данные до загрузки: форма та же, что у ответа API, — экран не «прыгает». */
export function emptyPlannerStats(): PlannerStats {
  return {
    today: { date: '', intensity: 0, seconds: 0, goalIntensity: 0 },
    goal: emptyPlannerGoal(),
    days: [],
    streak: 0,
    daysWithoutStudy: 0,
    opens: { week: 0, today: 0, streak: 0 },
  };
}

/**
 * Баллы числом по-русски: `12`, `12,5`.
 *
 * Не `toLocaleString`: разделитель зависит от ICU в Node и в браузере, а
 * SSR-разметка и клиент обязаны совпасть (иначе гидрация ругается). Запятая
 * ставится здесь руками.
 */
export function intensityText(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
}

/** Минуты из секунд (целые, как их читает человек: «8 мин», а не «7,6 мин»). */
export function minutesOf(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds / 60);
}

/**
 * Слово «балл» с согласованием: 1 балл, 2 балла, 5 баллов.
 *
 * Нужно, чтобы подписи читались по-русски, а не «12 балл».
 */
export function pointsWord(value: number): string {
  const abs = Math.abs(Math.round(value));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return 'балл';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'балла';
  return 'баллов';
}

/** «12 баллов», «1 балл» — число с согласованным словом. */
export function intensityLabel(value: number): string {
  const text = intensityText(value);
  // У дробного значения («12,5») слово всегда «балла»: «12,5 балла».
  const word = text.includes(',') ? 'балла' : pointsWord(value);
  return `${text} ${word}`;
}

/** «8 мин» — минуты с подписью; меньше минуты, но больше нуля — «меньше минуты». */
export function minutesLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 мин';
  const minutes = minutesOf(seconds);
  if (minutes < 1) return 'меньше минуты';
  return `${minutes} мин`;
}

/** Сумма интенсивности за дни (по четырём модулям микса — без отработок). */
export function weekMixPoints(days: PlannerDay[]): number {
  let total = 0;
  for (const day of days) {
    for (const module of PLANNER_MIX_MODULES) total += Number(day.byModule?.[module] ?? 0);
  }
  return Math.round(total * 10) / 10;
}

/**
 * Фактические доли разделов за неделю, проценты (целые).
 *
 * Считаются по **интенсивности**, а не по минутам: баллы — та метрика, которой
 * измеряется цель (`dailyIntensity`), и доли должны быть с ней одной природы.
 * Отработки (`drills`) в микс не входят — это разбор своих ошибок, а не раздел
 * плана. Если активности не было, все доли — нули (делить не на что); сумма
 * процентов после округления может быть 99 или 101 — это подпись, а не счёт.
 */
export function weekMixShares(days: PlannerDay[]): PlannerMix {
  const totals: PlannerMix = { cards: 0, exercises: 0, essays: 0, chat: 0 };
  for (const day of days) {
    for (const module of PLANNER_MIX_MODULES) {
      totals[module] += Number(day.byModule?.[module] ?? 0);
    }
  }
  const sum = PLANNER_MIX_MODULES.reduce((acc, module) => acc + totals[module], 0);
  if (sum <= 0) return { cards: 0, exercises: 0, essays: 0, chat: 0 };

  const shares: PlannerMix = { cards: 0, exercises: 0, essays: 0, chat: 0 };
  for (const module of PLANNER_MIX_MODULES) {
    shares[module] = Math.round((totals[module] / sum) * 100);
  }
  return shares;
}

/** Сумма микса: `0` — не задан, `100` — задан (остальное сервер отвергнет). */
export function mixSum(mix: PlannerMix): number {
  return PLANNER_MIX_MODULES.reduce((total, module) => total + Number(mix[module] ?? 0), 0);
}

/**
 * Текст ошибки запроса по-русски.
 *
 * `class-validator` на сервере отдаёт `message` массивом строк, сам сервис —
 * строкой; `$fetch` без ответа (обрыв) не отдаёт ничего. Приводим всё к одной
 * строке, чтобы `UAlert` не показывал «a,b,c» и не пугал пустотой.
 */
export function plannerErrorText(error: unknown, fallback: string): string {
  const message = (error as { data?: { message?: unknown } } | null)?.data?.message;
  if (typeof message === 'string' && message.trim()) return message;
  if (Array.isArray(message)) {
    const parts = message.filter(
      (part): part is string => typeof part === 'string' && part.trim() !== '',
    );
    if (parts.length) return parts.join('; ');
  }
  return fallback;
}
