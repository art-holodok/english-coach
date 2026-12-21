/**
 * Репетитор-планировщик (этап 8.2): анкета «зачем вы учите язык», предложение
 * плана моделью и дрейф-подсказка — правила и чистые функции.
 *
 * Зачем отдельный файл. Всё, что здесь есть, — это **правило продукта**, а не
 * работа с БД: какие ответы анкеты бывают, где границы чисел, когда факт недели
 * считается «великоват/маловат» (`drift`) и что уходит в промпт модели. Правило
 * записано один раз чистыми функциями, поэтому его можно перечитать глазами,
 * применить к любому дню/ответу и проверить без Nest и без SQL (та же логика,
 * что у `planner.intensity.ts`).
 *
 * Анкета живёт в `settings.planner.plan` (подсекция секции `planner`), а не в
 * отдельной таблице: владелец один, анкета — его настройки, а не сущность с
 * историей. `proposed` — последнее предложение модели: оно **не применяется
 * само**, а только предзаполняет черновик цели (`GoalForm`), поэтому в анкете и
 * лежит рядом с ответами.
 *
 * Важное правило: цель **никогда не меняется автоматически**. Дрейф — это
 * подсказка на экране («план, видимо, великоват — пересобрать?»), решение
 * всегда за владельцем.
 */

import { CEFR_LADDER } from '../errors/level.service';
import {
  PLANNER_MIX_MODULES,
  roundIntensity,
  type PlannerMixModule,
  type PlannerModule,
} from './planner.intensity';
import type { LlmMessage } from '../llm/llm.types';

/* ───────────────────────── анкета ───────────────────────── */

/** Режим цели: «поддерживать уровень» или «поднять уровень». */
export type PlanKind = 'maintain' | 'level_up';

/** Список режимов (он же порядок в форме и валидация `PATCH /api/planner/plan`). */
export const PLAN_KINDS: readonly PlanKind[] = ['maintain', 'level_up'];

/**
 * Навык, приоритет которого задаёт владелец (шкала 0..10).
 *
 * Шесть навыков вместо прежнего `focus` (D35): шкала выражает **намерение** —
 * «хочу больше заниматься этим», а не «сколько баллов набрать». Систему
 * интересуют относительные значения: где балл больше — там больше мотивации и
 * больше доля в плане.
 */
export type PlanSkill =
  | 'vocabulary'
  | 'grammar'
  | 'speaking'
  | 'writing'
  | 'reading'
  | 'listening';

/** Все шесть навыков в порядке показа (он же порядок валидации и подсказок). */
export const PLAN_SKILLS: readonly PlanSkill[] = [
  'vocabulary',
  'grammar',
  'speaking',
  'writing',
  'reading',
  'listening',
];

/** Границы шкалы приоритетов: `0` — «не сейчас», `10` — «очень хочу». */
export const PLAN_SKILL_MIN = 0;
export const PLAN_SKILL_MAX = 10;

/** Русские подписи навыков — один источник для формы, витрины и промптов. */
export const PLAN_SKILL_LABELS: Readonly<Record<PlanSkill, string>> = {
  vocabulary: 'Словарный запас',
  grammar: 'Грамматика',
  speaking: 'Разговорная практика',
  writing: 'Письмо',
  reading: 'Чтение',
  listening: 'Понимание на слух',
};

/** Приоритеты навыков: шесть целых `0..10`. */
export type PlanSkills = Record<PlanSkill, number>;

/** Нули — «приоритеты не заданы» (дефолт анкеты и чтение битого значения). */
export function emptyPlanSkills(): PlanSkills {
  return { vocabulary: 0, grammar: 0, speaking: 0, writing: 0, reading: 0, listening: 0 };
}

/**
 * Навык → модуль микса (`planner.mix`).
 *
 * Отработки (`drills`) в миксе нет и здесь: они следуют за грамматикой, как и
 * раньше. **У «понимания на слух» модуля нет вовсе** (`null`): в микс оно не
 * попадает, но уходит в промпт `propose` и в строку о цели репетитора (и в
 * будущие подборки этапа 11).
 */
export const PLAN_SKILL_MIX_MODULE: Readonly<Record<PlanSkill, PlannerMixModule | null>> = {
  vocabulary: 'cards',
  grammar: 'exercises',
  speaking: 'chat',
  writing: 'essays',
  reading: 'reading',
  listening: null,
};

/** Обратное соответствие: модуль микса → навык, который его питает. */
export const PLAN_MIX_MODULE_SKILL: Readonly<Record<PlannerMixModule, PlanSkill>> = {
  cards: 'vocabulary',
  exercises: 'grammar',
  essays: 'writing',
  chat: 'speaking',
  reading: 'reading',
};

/**
 * Ступени, до которых можно поднять уровень: та же `CEFR_LADDER`, что в профиле.
 *
 * Не своя копия списка: ступени — единая шкала проекта (`errors/level.service.ts`),
 * и «до какого уровня» на экране обязано совпадать с тем, что показывает профиль.
 */
export const PLAN_TARGET_LEVELS: readonly string[] = CEFR_LADDER;

/** Минуты в день, которые владелец готов заниматься: границы анкеты. */
export const PLAN_MINUTES_MIN = 5;
export const PLAN_MINUTES_MAX = 480;

/** Границы дневной цели по интенсивности — те же, что у `PATCH /api/planner/goal`. */
export const PLAN_DAILY_INTENSITY_MIN = 0;
export const PLAN_DAILY_INTENSITY_MAX = 500;

/** Сумма микса, когда он задан (как в цели); `0` — «микс не задан». */
export const PLAN_MIX_TOTAL = 100;

/** Дата `YYYY-MM-DD` (календарный день, тот же формат, что у дней «Плана»). */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Предложение модели: нагрузка, микс и «почему так» по-русски.
 *
 * Хранится в `plan.proposed` до следующей генерации и показывается на экране
 * карточкой (`ProposalCard`). Само по себе ничего не меняет: цель сохраняется
 * только кнопкой «Сохранить цель».
 */
export interface PlannerProposal {
  /** Дневная цель по интенсивности (целое 0..500). */
  dailyIntensity: number;
  /** Доли разделов, целые 0..100, в сумме ровно 100. */
  mix: Record<PlannerMixModule, number>;
  /** 1–2 предложения по-русски: почему нагрузка и доли именно такие. */
  rationale: string;
  /** Когда предложение собрано (ISO, UTC) — «собрано 16.12.2026». */
  generatedAt: string;
}

/** Ответы анкеты «зачем вы учите язык» + последнее предложение модели. */
export interface PlannerPlan {
  /** Режим цели; `null` — анкета не заполнена (и промпт репетитора о цели молчит). */
  kind: PlanKind | null;
  /** До какого уровня подниматься — только при `kind = 'level_up'`. */
  targetLevel?: string;
  /** Срок `YYYY-MM-DD`, строго позже сегодняшнего дня сервера. */
  deadline?: string;
  /** Сколько минут в день готов заниматься (целое 5..480). */
  minutesPerDay?: number;
  /** Приоритеты навыков по шкале `0..10` (все нули — «не заданы»). */
  skills: PlanSkills;
  /** Последнее предложение модели (или `null`). Никогда не применяется само. */
  proposed: PlannerProposal | null;
}

/** Пустая анкета — дефолт секции и то, что читается из битого значения в БД. */
export function emptyPlannerPlan(): PlannerPlan {
  return { kind: null, skills: emptyPlanSkills(), proposed: null };
}

/** Значение — режим из списка. */
export function isPlanKind(value: unknown): value is PlanKind {
  return typeof value === 'string' && (PLAN_KINDS as readonly string[]).includes(value);
}

/**
 * Приоритеты навыков из чего угодно: битое/вне `0..10` → `0`.
 *
 * Санитизация при чтении (и в `PATCH`): старый `focus` не читается вовсе —
 * миграция данных не нужна, дефолт — нули (D35). Дробное и строковое тоже
 * отбрасывается: шкала целая, «7.5» — не ответ.
 */
export function readPlanSkills(value: unknown): PlanSkills {
  const skills = emptyPlanSkills();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return skills;

  const raw = value as Record<string, unknown>;
  for (const skill of PLAN_SKILLS) {
    const part = raw[skill];
    if (typeof part !== 'number' || !Number.isInteger(part)) continue;
    if (part < PLAN_SKILL_MIN || part > PLAN_SKILL_MAX) continue;
    skills[skill] = part;
  }
  return skills;
}

/**
 * Целые доли в сумме ровно `total` методом наибольших остатков.
 *
 * Общая механика для двух мест: пост-обработки ответа модели
 * (`normalizeProposalMix`) и перевода приоритетов в микс (`skillsToMix`).
 * Каждая доля получает `floor(значение × total / сумма)`, а оставшиеся единицы
 * уходят самым большим остаткам (при равенстве — в порядке списка). Сумма
 * значений `0` — все доли нули: делить не на что.
 */
export function allocateShares(values: readonly number[], total = PLAN_MIX_TOTAL): number[] {
  const safe = values.map((part) => (Number.isFinite(part) && part > 0 ? part : 0));
  const sum = safe.reduce((acc, part) => acc + part, 0);
  if (sum <= 0 || !Number.isFinite(total) || total <= 0) return safe.map(() => 0);

  const scaled = safe.map((part, index) => {
    const exact = (part / sum) * total;
    const floor = Math.floor(exact);
    return { index, floor, remainder: exact - floor };
  });
  let left = total - scaled.reduce((acc, part) => acc + part.floor, 0);

  const order = [...scaled].sort((a, b) =>
    b.remainder === a.remainder ? a.index - b.index : b.remainder - a.remainder,
  );
  for (const item of order) {
    if (left <= 0) break;
    item.floor += 1;
    left -= 1;
  }
  return scaled.map((item) => item.floor);
}

/**
 * Приоритеты навыков → целевой микс (под капотом, без ручного ввода процентов).
 *
 * Доля модуля = балл навыка / сумма баллов **измеримых** навыков (тех, у кого
 * модуль есть: `vocabulary → cards`, `grammar → exercises`, `speaking → chat`,
 * `writing → essays`, `reading → reading`). «Понимание на слух» модуля не имеет и
 * в микс не попадает. Сумма измеримых `0` — микс не задан (все доли нули).
 */
export function skillsToMix(skills: PlanSkills): Record<PlannerMixModule, number> {
  const readable = readPlanSkills(skills);
  const shares = allocateShares(
    PLANNER_MIX_MODULES.map((module) => readable[PLAN_MIX_MODULE_SKILL[module]]),
    PLAN_MIX_TOTAL,
  );

  const mix: Record<PlannerMixModule, number> = {
    cards: 0,
    exercises: 0,
    essays: 0,
    chat: 0,
    reading: 0,
  };
  PLANNER_MIX_MODULES.forEach((module, index) => {
    mix[module] = shares[index] ?? 0;
  });
  return mix;
}

/**
 * Сколько навыков называем приоритетами в строке о цели: два самых высоких.
 *
 * Больше — уже перечисление всего списка, а не приоритеты. Два — ровно та
 * фраза, которую читает репетитор: «приоритеты — разговорная практика и
 * понимание на слух».
 */
export const PLAN_PRIORITY_SKILLS_MAX = 2;

/**
 * Приоритеты навыков словами (промпт и подсказки): два самых высоких балла.
 *
 * Шкала выражает **относительные** намерения, поэтому в строку о цели идут
 * только верхние навыки (а не все шесть с числами). Все нули — приоритетов нет;
 * все шесть равны — тоже нет (не из чего выбирать). Важно: сюда попадает и
 * «понимание на слух» — у него нет модуля, но в промпте репетитора оно значимо.
 */
export function prioritySkills(skills: PlanSkills): PlanSkill[] {
  const readable = readPlanSkills(skills);
  const ranked = PLAN_SKILLS.map((skill) => ({ skill, score: readable[skill] })).filter(
    (item) => item.score > 0,
  );
  if (ranked.length === 0) return [];

  const top = ranked.reduce((max, item) => Math.max(max, item.score), 0);
  if (ranked.length === PLAN_SKILLS.length && ranked.every((item) => item.score === top)) return [];

  // `sort` стабильный: равные баллы остаются в порядке списка навыков.
  return [...ranked]
    .sort((a, b) => b.score - a.score)
    .slice(0, PLAN_PRIORITY_SKILLS_MAX)
    .map((item) => item.skill);
}

/** Значение — ступень CEFR из лестницы. */
export function isPlanTargetLevel(value: unknown): value is string {
  return typeof value === 'string' && PLAN_TARGET_LEVELS.includes(value);
}

/**
 * Значение — настоящая календарная дата `YYYY-MM-DD`.
 *
 * Проверяем не только форму строки, но и существование дня (`2026-02-31` — не
 * дата): `Date.UTC` сам переносит лишние сутки, поэтому сверяем обратное
 * преобразование.
 */
export function isPlanDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = DATE_RE.exec(value.trim());
  if (!parts) return false;

  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  return (
    back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === day
  );
}

/** Целое минут в день в границах анкеты или `null`. */
export function readPlanMinutes(value: unknown): number | null {
  const usable =
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && value.trim() !== '');
  if (!usable) return null;

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < PLAN_MINUTES_MIN || parsed > PLAN_MINUTES_MAX) {
    return null;
  }
  return parsed;
}

/** Доли микса: все пять целые 0..100 и сумма ровно 0 («не задан») или 100. */
export function isPlanMix(value: unknown): value is Record<PlannerMixModule, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;

  const raw = value as Record<string, unknown>;
  let sum = 0;
  for (const module of PLANNER_MIX_MODULES) {
    const part = raw[module];
    if (typeof part !== 'number' || !Number.isInteger(part) || part < 0 || part > 100) return false;
    sum += part;
  }
  return sum === 0 || sum === PLAN_MIX_TOTAL;
}

/* ───────────────────────── дрейф ───────────────────────── */

/**
 * Подсказка «план великоват или маловат» — только текстом на экране.
 *
 * `under` — владелец стабильно не добирает до цели (план, видимо, великоват),
 * `over` — стабильно перевыполняет (маловат), `null` — всё в норме или данных
 * мало. Цель при этом **не меняется**: правило лишь предлагает пересобрать план.
 */
export type PlannerDrift = 'under' | 'over' | null;

/**
 * Сколько дней из недели должны выйти за границу, чтобы появилась подсказка.
 *
 * Пять из семи: один-два «пустых» дня — это жизнь (болезнь, поездка), и сигнал
 * по ним был бы шумом, который быстро перестают читать.
 */
export const DRIFT_MIN_DAYS = 5;

/**
 * Границы «нормы» относительно дневной цели.
 *
 * −50 % и +50 %: полоса достаточно широкая, чтобы не реагировать на колебания
 * по дням, и достаточно узкая, чтобы поймать систематический перекос (цель 40,
 * а по факту 10–15 баллов каждый день — это `under`).
 */
export const DRIFT_UNDER_RATIO = 0.5;
export const DRIFT_OVER_RATIO = 1.5;

/**
 * Дрейф недели относительно цели — детерминированное правило.
 *
 * `days` — недельная витрина «Плана» (7 дней, последний — сегодня; сегодняшний
 * день неполный, но в правиле участвует: иначе «under» никогда не появлялся бы
 * до полуночи). Цель `0` — «цель не задана», подсказки нет.
 *
 * Дни без активности дают `intensity: 0` и честно считаются «меньше половины
 * цели» — это и есть «не добираю». Возвращаем `under`, только если таких дней
 * `DRIFT_MIN_DAYS` и больше; `over` — по симметричному правилу.
 */
export function computeDrift(
  days: ReadonlyArray<{ intensity: number }>,
  goalIntensity: number,
): PlannerDrift {
  if (!Number.isFinite(goalIntensity) || goalIntensity <= 0) return null;
  if (!Array.isArray(days) || days.length === 0) return null;

  let under = 0;
  let over = 0;
  for (const day of days) {
    const intensity = Number(day?.intensity ?? 0);
    const value = Number.isFinite(intensity) ? intensity : 0;
    if (value < goalIntensity * DRIFT_UNDER_RATIO) under += 1;
    if (value > goalIntensity * DRIFT_OVER_RATIO) over += 1;
  }

  if (under >= DRIFT_MIN_DAYS) return 'under';
  if (over >= DRIFT_MIN_DAYS) return 'over';
  return null;
}

/* ───────────────────────── строка о цели для промпта ───────────────────────── */

/** Слово с русским согласованием: 1 минуты, 2 минут, 5 минут (родительный падеж). */
function plural(count: number, forms: [string, string, string]): string {
  const abs = Math.abs(Math.round(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

/** `YYYY-MM-DD` → `ДД.ММ.ГГГГ` (как в промпте репетитора и на экране). */
export function formatPlanDate(date: string): string {
  const parts = DATE_RE.exec(String(date ?? '').trim());
  if (!parts) return '';
  return `${parts[3]}.${parts[2]}.${parts[1]}`;
}

/** Подпись навыка строчными — для строки промпта (там она внутри предложения). */
export function skillLabelPlain(skill: PlanSkill): string {
  const label = PLAN_SKILL_LABELS[skill];
  return label ? `${label.charAt(0).toLowerCase()}${label.slice(1)}` : String(skill);
}

/** Перечисление по-русски: «A», «A и B», «A, B и C». */
function joinRu(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} и ${items[items.length - 1]}`;
}

/** Режим словами. */
export function planKindLabel(kind: PlanKind | null): string | null {
  if (kind === 'maintain') return 'поддерживать уровень';
  if (kind === 'level_up') return 'поднять уровень';
  return null;
}

/**
 * Одна строка о цели ученика для промпта репетитора (`PromptService`).
 *
 * `null` — анкета не заполнена (`kind: null`): строки в промпте нет совсем, и
 * репетитор о цели ничего не знает (как и раньше). Строка собирается только из
 * ответов анкеты: «Цель ученика: поднять уровень до B2 к 15.03.2026, приоритеты —
 * разговорная практика и понимание на слух». Приоритеты — два самых высоких
 * балла шкалы `0..10` (`prioritySkills`, включая аудирование, у которого модуля
 * нет). Личных заметок владельца здесь нет и быть не может.
 */
export function planGoalLine(plan: PlannerPlan | null | undefined): string | null {
  if (!plan || !isPlanKind(plan.kind)) return null;

  const parts: string[] = [];
  const mode = planKindLabel(plan.kind);
  const deadline = formatPlanDate(plan.deadline ?? '');

  // Режим и срок — одна часть фразы: «поднять уровень до B2 к 15.03.2026»,
  // а не «поднять уровень до B2, к 15.03.2026».
  if (plan.kind === 'level_up' && isPlanTargetLevel(plan.targetLevel)) {
    parts.push(`${mode} до ${plan.targetLevel}${deadline ? ` к ${deadline}` : ''}`);
  } else {
    parts.push(`${mode}${deadline ? ` к ${deadline}` : ''}`);
  }

  const priorities = prioritySkills(plan.skills).map(skillLabelPlain);
  if (priorities.length > 0) {
    parts.push(`${priorities.length > 1 ? 'приоритеты' : 'приоритет'} — ${joinRu(priorities)}`);
  }

  const minutes = readPlanMinutes(plan.minutesPerDay);
  if (minutes !== null) {
    parts.push(`около ${minutes} ${plural(minutes, ['минуты', 'минут', 'минут'])} в день`);
  }

  return `Цель ученика: ${parts.join(', ')}.`;
}

/* ───────────────────────── промпт предложения ───────────────────────── */

/** Сколько токенов просим: нагрузка, микс и «почему так» — один короткий JSON. */
export const PLAN_PROPOSAL_MAX_TOKENS = 500;

/**
 * Температура ниже единицы: план — не творчество, а расчёт по факту и ответам;
 * схема при этом жёсткая, поэтому небольшое разнообразие формулировок не мешает.
 */
export const PLAN_PROPOSAL_TEMPERATURE = 0.4;

/** Длина «почему так»: два предложения по-русски (обрезаем, если модель разошлась). */
export const PLAN_RATIONALE_MAX = 400;

/** Обрезка «почему так» по лимиту, без разрыва посреди слова. */
export function trimRationale(value: unknown, limit = PLAN_RATIONALE_MAX): string {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= limit) return text;

  const cut = text.slice(0, Math.max(0, limit - 1));
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > limit / 2 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}…`;
}

/** Профиль, каким он нужен промпту предложения (подмножество `LearnerProfile`). */
export interface PlanProposalProfile {
  level: string | null;
  /** Цели владельца из профиля — свободные строки, как он их написал. */
  goals: string[];
  /** Частые ошибки: тема и пример фразы (если есть). */
  errors: Array<{ kind: string; example?: string }>;
}

/** Факт за окно (14 дней) — то, что сервер уже посчитал по таблицам. */
export interface PlanProposalFact {
  /** Длина окна в днях (`PLAN_FACT_DAYS`). */
  windowDays: number;
  /** Сколько дней в окне было с активностью (интенсивность > 0). */
  activeDays: number;
  /** Серия дней подряд с занятиями на сегодня. */
  streak: number;
  /** Сумма баллов интенсивности за окно. */
  intensityTotal: number;
  /** Среднее за день окна (баллы). */
  intensityPerDay: number;
  /** Баллы по модулям за окно. */
  intensityByModule: Record<PlannerModule, number>;
  /** Секунды активного времени за окно (сумма по модулям). */
  secondsTotal: number;
  /** Текущая цель по интенсивности (`0` — не задана). */
  goalIntensity: number;
  /** Текущий микс (в сумме 0 — не задан, или 100). */
  mix: Record<PlannerMixModule, number>;
}

/** Длина окна факта: две недели — достаточно, чтобы увидеть привычку, и не «год». */
export const PLAN_FACT_DAYS = 14;

/** Строка приоритетов для промпта: все шесть навыков с баллами шкалы `0..10`. */
function skillsLine(skills: PlanSkills): string {
  const readable = readPlanSkills(skills);
  return PLAN_SKILLS.map((skill) => `${skillLabelPlain(skill)} ${readable[skill]}`).join(', ');
}

/** Ориентир долей из приоритетов (для промпта) или `null`, если измеримых нет. */
function prioritiesMixLine(skills: PlanSkills): string | null {
  const mix = skillsToMix(skills);
  const sum = PLANNER_MIX_MODULES.reduce((acc, module) => acc + mix[module], 0);
  if (sum <= 0) return null;
  return PLANNER_MIX_MODULES.map((module) => `${module} ${mix[module]}%`).join(', ');
}

/**
 * Сообщения для модели: роль «репетитор-планировщик», ответы анкеты, профиль и
 * факт двух недель.
 *
 * Один короткий структурированный вызов: бесплатные модели отвечают медленно и
 * часто шумят, поэтому промпт просит **строгий JSON**, прямо называет поля и
 * фиксирует границы (`dailyIntensity` 0..500, `mix` — пять долей в сумме ровно
 * 100). Пост-обработка в коде всё равно доводит числа до контракта
 * (`normalizePlanProposal`): модель может ошибиться, а контракт — нет.
 *
 * Профиль и ответы владельца в логи не попадают (D27: free-модели могут
 * логировать промпты) — в `llm_calls` пишутся только токены и `ms`.
 */
export function buildPlanProposalMessages(
  plan: PlannerPlan,
  profile: PlanProposalProfile,
  fact: PlanProposalFact,
): LlmMessage[] {
  const system = [
    'Ты — репетитор-планировщик английского языка. Помоги русскоязычному ученику',
    'выбрать дневную нагрузку и распределение разделов на ближайшие недели.',
    'Ты не ведёшь диалог: ответ — строго JSON.',
    '',
    'Верни JSON ровно такой формы:',
    '{',
    '  "dailyIntensity": 40,',
    '  "mix": { "cards": 35, "exercises": 25, "essays": 15, "chat": 15, "reading": 10 },',
    '  "rationale": "1–2 предложения по-русски: почему нагрузка и доли именно такие"',
    '}',
    '',
    'Правила:',
    `1. dailyIntensity — целое число баллов в день от ${PLAN_DAILY_INTENSITY_MIN} до ${PLAN_DAILY_INTENSITY_MAX}.`,
    '   Балл — это усилие: повторение карточки 1, продукция 3, задание упражнения 2,',
    '   сообщение в занятии 1, сочинение — 0,15 за слово (≈15 за 100 слов), дочитанная глава',
    '   книги 2.',
    `2. mix — доли разделов: cards (карточки), exercises (упражнения), essays (сочинения),`,
    `   chat (занятия с репетитором), reading (чтение книг). Каждая доля — целое 0..100, сумма ровно ${PLAN_MIX_TOTAL}.`,
    '3. Опирайся на факт последних недель: если ученик занимается мало, не ставь план,',
    '   который он заведомо не выполнит; если занимается больше — нагрузку можно поднять',
    '   умеренно (не больше чем в полтора раза от привычной).',
    '4. Учитывай ответы анкеты: режим (поддерживать уровень или поднять), срок и сколько',
    '   минут в день он готов заниматься.',
    '5. Микс разделов опирается на приоритеты ученика (шкала 0..10: больше балл — больше',
    '   хочется заниматься этим навыком): словарный запас → cards, грамматика → exercises,',
    '   разговорная практика → chat, письмо → essays, чтение → reading. У «понимания на',
    '   слух» модуля нет: в миксе его не выделяй, но упомяни его в rationale, если балл высокий.',
    '   Если приоритеты не заданы (все нули) — распредели разделы по факту и цели.',
    '6. rationale — по-русски, 1–2 предложения: объясни выбор простыми словами, без',
    '   обещаний и без упрёков.',
    '7. Никакого текста вокруг JSON, только сам JSON.',
  ].join('\n');

  const mode =
    plan.kind === 'level_up'
      ? `поднять уровень${isPlanTargetLevel(plan.targetLevel) ? ` до ${plan.targetLevel}` : ''}`
      : 'поддерживать уровень';
  const deadline = formatPlanDate(plan.deadline ?? '');
  const minutes = readPlanMinutes(plan.minutesPerDay);

  const prioritiesMix = prioritiesMixLine(plan.skills);
  const survey = [
    `- Режим: ${mode}`,
    `- Срок: ${deadline || 'не указан'}`,
    `- Готов заниматься: ${minutes !== null ? `${minutes} минут в день` : 'не указано'}`,
    `- Приоритеты навыков (0–10): ${skillsLine(plan.skills)}`,
    `- Доли по приоритетам: ${prioritiesMix ?? 'не заданы (все нули)'}`,
  ];

  const goals = profile.goals
    .map((goal) => String(goal ?? '').replace(/\s+/g, ' ').trim())
    .filter((goal) => goal.length > 0)
    .slice(0, 5);
  const errors = profile.errors
    .map((error) => {
      const kind = String(error?.kind ?? '').replace(/\s+/g, ' ').trim();
      if (!kind) return '';
      const example = String(error?.example ?? '').replace(/\s+/g, ' ').trim();
      return example ? `${kind} — пример: «${example}»` : kind;
    })
    .filter((line) => line.length > 0)
    .slice(0, 6);

  const profileLines = [
    `- Уровень: ${profile.level ?? 'не определён'}`,
    `- Цели из профиля: ${goals.length > 0 ? goals.join('; ') : 'не указаны'}`,
    `- Частые ошибки: ${errors.length > 0 ? errors.join('; ') : 'пока не отмечены'}`,
  ];

  const byModule = PLANNER_MIX_MODULES.map(
    (module) => `${module} ${intensityText(fact.intensityByModule?.[module] ?? 0)}`,
  ).join(', ');
  const drills = intensityText(fact.intensityByModule?.drills ?? 0);
  const minutesTotal = Math.round((Number(fact.secondsTotal ?? 0) || 0) / 60);

  const mixSum = PLANNER_MIX_MODULES.reduce((sum, module) => sum + Number(fact.mix?.[module] ?? 0), 0);
  const currentGoal =
    fact.goalIntensity > 0
      ? `${intensityText(fact.goalIntensity)} баллов в день` +
        (mixSum > 0
          ? `, доли: ${PLANNER_MIX_MODULES.map((module) => `${module} ${fact.mix[module]}%`).join(', ')}`
          : '')
      : 'не задана';

  const factLines = [
    `- Дней с занятиями: ${fact.activeDays} из ${fact.windowDays}; серия подряд — ${fact.streak}`,
    `- Баллы: всего ${intensityText(fact.intensityTotal)}, в среднем ${intensityText(fact.intensityPerDay)} в день`,
    `- Баллы по разделам: ${byModule}, отработки ${drills}`,
    `- Время в приложении: ${minutesTotal} мин`,
    `- Текущая цель: ${currentGoal}`,
  ];

  const user = [
    'Ответы ученика на вопросы «зачем вы учите язык»:',
    ...survey,
    '',
    'Профиль ученика:',
    ...profileLines,
    '',
    `Факт за последние ${fact.windowDays} дней:`,
    ...factLines,
    '',
    'Собери один план: дневную нагрузку в баллах, доли разделов и короткое объяснение.',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** Баллы числом по-русски (`12`, `12,5`) — как на экране, без `toLocaleString`. */
function intensityText(value: number): string {
  const rounded = roundIntensity(Number(value) || 0);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
}

/* ───────────────────────── пост-обработка ответа модели ───────────────────────── */

/**
 * Что подставляем, если модель не дала числа (или дала мусор).
 *
 * План не должен «пропадать» из-за странного ответа: нагрузка 20 баллов и
 * распределение 40/15/15/20/10 (карточки/упражнения/сочинения/занятия/чтение) —
 * безопасная середина, которую владелец дальше подправляет шагом ±20 %
 * («Полегче»/«Амбициознее»): предложение — черновик, а не приказ.
 */
export const PLAN_PROPOSAL_FALLBACK = {
  dailyIntensity: 20,
  mix: {
    cards: 40,
    exercises: 15,
    essays: 15,
    chat: 20,
    reading: 10,
  } as Record<PlannerMixModule, number>,
  rationale: 'План собран по ответам анкеты и факту последних двух недель.',
};

/**
 * «Почему так» по умолчанию, когда модель не сказала ничего осмысленного.
 *
 * Текст по-русски: карточка предложения обязана объяснить выбор даже тогда,
 * когда модель промолчала (`DESIGN.md` §5 — на экране текст для человека).
 */
export function normalizeRationale(value: unknown): string {
  return trimRationale(value) || PLAN_PROPOSAL_FALLBACK.rationale;
}

/** Число из ответа модели (число или строка с числом); `null` — не разобрали. */
function readNumber(value: unknown): number | null {
  const raw = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(raw)) return null;
  return raw;
}

/**
 * Дневная нагрузка из ответа модели: целое в границах `PATCH /goal` (0..500).
 *
 * Клампим, а не отбрасываем: число — подсказка экрана, и из-за «600» или «0,5»
 * терять всё предложение было бы глупо. Мусор — дефолт.
 */
export function normalizeProposalIntensity(value: unknown): number {
  const raw = readNumber(value);
  if (raw === null) return PLAN_PROPOSAL_FALLBACK.dailyIntensity;
  const rounded = Math.round(raw);
  return Math.min(
    PLAN_DAILY_INTENSITY_MAX,
    Math.max(PLAN_DAILY_INTENSITY_MIN, Number.isFinite(rounded) ? rounded : 0),
  );
}

/**
 * Микс из ответа модели: пять целых процентов, в сумме **ровно 100**.
 *
 * Модель часто ошибается в сумме (99, 101, «97»), а `PATCH /api/planner/goal`
 * принимает только 0 или 100 — иначе черновик нельзя сохранить одним нажатием.
 * Поэтому доли приводятся к 100 методом наибольших остатков (`allocateShares`:
 * та же механика, что у микса из приоритетов — `skillsToMix`). Пустой/нулевой микс —
 * дефолт: «ничего не предложить» хуже, чем середина.
 */
export function normalizeProposalMix(value: unknown): Record<PlannerMixModule, number> {
  const raw = (value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {}) as Record<string, unknown>;

  const values = PLANNER_MIX_MODULES.map((module) => {
    const parsed = readNumber(raw[module]);
    if (parsed === null || parsed <= 0) return 0;
    return Math.min(100, parsed);
  });
  const shares = allocateShares(values, PLAN_MIX_TOTAL);
  if (shares.reduce((total, part) => total + part, 0) <= 0) {
    return { ...PLAN_PROPOSAL_FALLBACK.mix };
  }

  const mix = { ...PLAN_PROPOSAL_FALLBACK.mix };
  PLANNER_MIX_MODULES.forEach((module, index) => {
    mix[module] = shares[index] ?? 0;
  });
  return mix;
}

/** Итог пост-обработки ответа модели: то, что сохраняется в `plan.proposed`. */
export interface NormalizedProposal {
  dailyIntensity: number;
  mix: Record<PlannerMixModule, number>;
  rationale: string;
}

/**
 * Ответ модели → контракт `PATCH /api/planner/goal` + «почему так».
 *
 * Ровно тот же приём, что у темы сочинения: значения из ответа модели не
 * считаются доверенными, а доводятся до границ и формы, которую ждёт экран
 * (`GoalForm`). Ничего не падает: невалидный JSON модели отсекает шлюз
 * (`llm_invalid_json`), а странные числа — эта функция.
 */
export function normalizePlanProposal(data: unknown): NormalizedProposal {
  const raw = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    dailyIntensity: normalizeProposalIntensity(raw.dailyIntensity ?? raw.daily_intensity),
    mix: normalizeProposalMix(raw.mix),
    rationale: normalizeRationale(raw.rationale ?? raw.why),
  };
}

/**
 * Предложение из настроек: та же форма, что у ответа модели, плюс `generatedAt`.
 *
 * Битое значение читается как `null` («предложения нет»), а не как половина
 * карточки: ручная правка БД не должна ломать экран «План».
 */
export function readProposal(value: unknown): PlannerProposal | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const raw = value as Record<string, unknown>;
  const intensity = readNumber(raw.dailyIntensity);
  const generatedAt = typeof raw.generatedAt === 'string' ? raw.generatedAt.trim() : '';
  const rationale = trimRationale(raw.rationale);

  if (intensity === null || !Number.isFinite(intensity)) return null;
  const dailyIntensity = Math.round(intensity);
  if (dailyIntensity < PLAN_DAILY_INTENSITY_MIN || dailyIntensity > PLAN_DAILY_INTENSITY_MAX) {
    return null;
  }
  if (!isPlanMix(raw.mix)) return null;
  if (!rationale || !generatedAt) return null;

  const mix = raw.mix as Record<PlannerMixModule, number>;
  return {
    dailyIntensity,
    mix: {
      cards: mix.cards,
      exercises: mix.exercises,
      essays: mix.essays,
      chat: mix.chat,
      reading: mix.reading,
    },
    rationale,
    generatedAt,
  };
}
