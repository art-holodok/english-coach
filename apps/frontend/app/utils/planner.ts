/**
 * «План» (этапы 8.1 + 8.2): типы ответа API и маленькие чистые помощники экрана.
 *
 * Один файл на все места: страница `/plan`, недельный график
 * (`components/plan/WeekIntensity.vue`), форма цели (`components/plan/GoalForm.vue`),
 * анкета «зачем вы учите язык» (`components/plan/PlanSurvey.vue`), карточка
 * предложения (`components/plan/ProposalCard.vue`) и композабл замера времени
 * (`composables/useActivityTime.ts`). Если тип описывать в компоненте, второе
 * место молча разойдётся с первым.
 *
 * Контракт — `GET /api/planner/stats` (`apps/backend/src/planner/planner.service.ts`):
 *   `today` — сегодняшний день против цели (`goalIntensity` = 0 — цель не задана);
 *   `goal` — цель (`dailyIntensity` + доли `mix`);
 *   `days` — ровно 7 дней по возрастанию даты (пустые дни — нули, а не пропуск);
 *   `streak` — дни подряд с интенсивностью > 0 (пустой сегодняшний день серию
 *   вчера не рвёт); `daysWithoutStudy` — полных дней без активности; `opens` —
 *   счётчик открытий приложения (D25) отдельной строкой; `drift` — подсказка
 *   «план великоват/маловат» (`under`/`over`/`null`, цель сама не меняется).
 *
 * Контракт анкеты — `GET/PATCH /api/planner/plan` + `POST /api/planner/plan/propose`
 * (этап 8.2): подсекция `plan` секции `settings.planner`.
 *
 * Даты — `YYYY-MM-DD` в зоне сервера: это календарные дни, а не моменты
 * времени, поэтому сравнивать и подписывать их надо как дни (`utils/datetime.ts`).
 */

/** Модули, по которым считается активность (фиксированный список сервера). */
export type PlannerModule = 'cards' | 'exercises' | 'essays' | 'chat' | 'drills' | 'reading';

/** Все модули — тот же порядок, что в API. */
export const PLANNER_MODULES: PlannerModule[] = [
  'cards',
  'exercises',
  'essays',
  'chat',
  'drills',
  'reading',
];

/** Модули, между которыми делится целевой микс (без отработок). */
export type PlannerMixModule = 'cards' | 'exercises' | 'essays' | 'chat' | 'reading';

/** Порядок модулей микса — он же порядок полей в форме цели. */
export const PLANNER_MIX_MODULES: PlannerMixModule[] = [
  'cards',
  'exercises',
  'essays',
  'chat',
  'reading',
];

/** Короткие подписи модулей для микса и легенды. */
export const PLANNER_MIX_LABELS: Record<PlannerMixModule, string> = {
  cards: 'Карточки',
  exercises: 'Упражнения',
  essays: 'Сочинения',
  chat: 'Занятия',
  reading: 'Чтение',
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
  /** Подсказка «план великоват/маловат»; `null` — всё в норме или цели нет. */
  drift: PlannerDrift;
}

/** Цель «не задана»: ноль баллов и нулевой микс. */
export function emptyPlannerGoal(): PlannerGoal {
  return { dailyIntensity: 0, mix: { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 } };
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
    drift: null,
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

/** Сумма интенсивности за дни (по пяти модулям микса — без отработок). */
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
  const totals: PlannerMix = { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 };
  for (const day of days) {
    for (const module of PLANNER_MIX_MODULES) {
      totals[module] += Number(day.byModule?.[module] ?? 0);
    }
  }
  const sum = PLANNER_MIX_MODULES.reduce((acc, module) => acc + totals[module], 0);
  if (sum <= 0) return { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 };

  const shares: PlannerMix = { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 };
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

/* ───────────────────────── анкета и репетитор (8.2) ───────────────────────── */

/** Режим цели: «поддерживать уровень» или «поднять уровень». */
export type PlanKind = 'maintain' | 'level_up';

/** Список режимов — тот же порядок, что в API. */
export const PLAN_KINDS: PlanKind[] = ['maintain', 'level_up'];

/**
 * Навык, приоритет которого задаёт владелец (шкала `0..10`) вместо прежнего
 * `focus` (D35): шкала выражает намерение — «хочу больше заниматься этим».
 */
export type PlanSkill =
  | 'vocabulary'
  | 'grammar'
  | 'speaking'
  | 'writing'
  | 'reading'
  | 'listening';

/** Все шесть навыков — тот же порядок, что в API. */
export const PLAN_SKILLS: PlanSkill[] = [
  'vocabulary',
  'grammar',
  'speaking',
  'writing',
  'reading',
  'listening',
];

/** Границы шкалы приоритетов — те же, что в DTO сервера (`update-plan.dto.ts`). */
export const PLAN_SKILL_MIN = 0;
export const PLAN_SKILL_MAX = 10;

/** Русские подписи навыков (один источник для формы и витрины). */
export const PLAN_SKILL_LABELS: Record<PlanSkill, string> = {
  vocabulary: 'Словарный запас',
  grammar: 'Грамматика',
  speaking: 'Разговорная практика',
  writing: 'Письмо',
  reading: 'Чтение',
  listening: 'Понимание на слух',
};

/** Приоритеты навыков: шесть целых `0..10` (все нули — «не заданы»). */
export type PlanSkills = Record<PlanSkill, number>;

/** Нули — «приоритеты не заданы» (дефолт анкеты и битого ответа). */
export function emptyPlanSkills(): PlanSkills {
  return { vocabulary: 0, grammar: 0, speaking: 0, writing: 0, reading: 0, listening: 0 };
}

/** Приоритеты из ответа сервера: битое/вне `0..10` → `0` (как в `SettingsService`). */
export function normalizePlanSkills(raw: unknown): PlanSkills {
  const skills = emptyPlanSkills();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return skills;

  const source = raw as Record<string, unknown>;
  for (const skill of PLAN_SKILLS) {
    const value = source[skill];
    if (typeof value !== 'number' || !Number.isInteger(value)) continue;
    if (value < PLAN_SKILL_MIN || value > PLAN_SKILL_MAX) continue;
    skills[skill] = value;
  }
  return skills;
}

/**
 * Ступени, до которых можно поднять уровень: `CEFR_LADDER` бэкенда.
 *
 * Своя копия списка в фронтенде нужна только потому, что бэкенд не отдаёт
 * лестницу отдельной ручкой; порядок и состав совпадают с профилем.
 */
export const PLAN_TARGET_LEVELS = ['A1', 'A2', 'B1', 'B1+', 'B2', 'C1', 'C2'];

/** Минуты в день: границы анкеты (те же, что в DTO сервера). */
export const PLAN_MINUTES_MIN = 5;
export const PLAN_MINUTES_MAX = 480;

/** Короткие подписи режимов. */
export const PLAN_KIND_LABELS: Record<PlanKind, string> = {
  maintain: 'Поддерживать уровень',
  level_up: 'Поднять уровень',
};

/**
 * Предложение модели: нагрузка, микс и «почему так».
 *
 * Предложение **не применяется само**: оно только заполняет черновик цели,
 * сохраняет владелец кнопкой «Сохранить цель».
 */
export interface PlannerProposal {
  dailyIntensity: number;
  mix: PlannerMix;
  rationale: string;
  generatedAt: string;
}

/** Ответы анкеты «зачем вы учите язык» + последнее предложение модели. */
export interface PlannerPlan {
  kind: PlanKind | null;
  targetLevel?: string;
  deadline?: string;
  minutesPerDay?: number;
  /** Приоритеты навыков `0..10` (все нули — не заданы). */
  skills: PlanSkills;
  proposed: PlannerProposal | null;
}

/** Анкета не заполнена: так выглядит ответ по умолчанию. */
export function emptyPlannerPlan(): PlannerPlan {
  return { kind: null, skills: emptyPlanSkills(), proposed: null };
}

/**
 * Подсказка «план великоват/маловат» (`stats.drift`).
 *
 * `under` — не добираю до цели (план, видимо, великоват), `over` — стабильно
 * перевыполняю (маловат). Цель сама не меняется: подсказка только предлагает
 * пересобрать план.
 */
export type PlannerDrift = 'under' | 'over' | null;

/** Текст мягкой подсказки по дрейфу; `null` — подсказки нет. */
export function driftHint(drift: PlannerDrift): string | null {
  if (drift === 'under') {
    return 'План, видимо, великоват: большую часть недели цель не добирается. Пересобрать?';
  }
  if (drift === 'over') {
    return 'План, видимо, маловат: большую часть недели цель перевыполняется. Пересобрать?';
  }
  return null;
}

/** `YYYY-MM-DD` → `ДД.ММ.ГГГГ` (без `toLocaleString`: SSR и клиент обязаны совпасть). */
export function planDateLabel(date: string | null | undefined): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? '').trim());
  if (!parts) return '';
  return `${parts[3]}.${parts[2]}.${parts[1]}`;
}

/** Дата и время из ISO-строки (`generatedAt` предложения) — `ДД.ММ.ГГГГ` по Москве. */
export function proposalDateLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Europe/Moscow',
  }).format(date);
}

/** Анкета отвечена хотя бы по режиму (`kind`) — только тогда есть что собирать. */
export function planAnswered(plan: PlannerPlan): boolean {
  return plan.kind === 'maintain' || plan.kind === 'level_up';
}

/**
 * Ответ сервера `GET/PATCH /api/planner/plan` → полная анкета.
 *
 * Старый/частичный ответ не должен ломать экран: недостающие поля берутся из
 * пустой анкеты, а `kind` проверяется по списку, `skills` — по шкале `0..10`
 * (старый `focus` не читается вовсе).
 */
export function normalizePlannerPlan(raw: unknown): PlannerPlan {
  const fallback = emptyPlannerPlan();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;

  const source = raw as Partial<PlannerPlan>;
  const plan: PlannerPlan = { ...fallback };
  plan.kind = PLAN_KINDS.includes(source.kind as PlanKind) ? (source.kind as PlanKind) : null;
  plan.skills = normalizePlanSkills(source.skills);

  if (plan.kind === 'level_up' && PLAN_TARGET_LEVELS.includes(String(source.targetLevel ?? ''))) {
    plan.targetLevel = String(source.targetLevel);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(source.deadline ?? ''))) {
    plan.deadline = String(source.deadline);
  }
  const minutes = Number(source.minutesPerDay);
  if (Number.isInteger(minutes) && minutes >= PLAN_MINUTES_MIN && minutes <= PLAN_MINUTES_MAX) {
    plan.minutesPerDay = minutes;
  }
  plan.proposed = normalizeProposal(source.proposed);
  return plan;
}

/** Предложение из ответа сервера: без него — `null`, битое — тоже `null`. */
export function normalizeProposal(raw: unknown): PlannerProposal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const source = raw as Partial<PlannerProposal>;
  const intensity = Number(source.dailyIntensity);
  const rationale = String(source.rationale ?? '').trim();
  const generatedAt = String(source.generatedAt ?? '').trim();
  if (!Number.isFinite(intensity) || !rationale || !generatedAt) return null;

  const mix = emptyPlannerGoal().mix;
  for (const module of PLANNER_MIX_MODULES) {
    const value = Number((source.mix as PlannerMix | undefined)?.[module] ?? 0);
    mix[module] = Number.isFinite(value) ? value : 0;
  }
  return { dailyIntensity: intensity, mix, rationale, generatedAt };
}
