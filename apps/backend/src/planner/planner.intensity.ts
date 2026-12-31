/**
 * Интенсивность занятий: веса, чистые функции и арифметика календарных дней.
 *
 * Зачем отдельный файл без БД: «сколько сделано за день» — это правило продукта
 * (этап 8, `docs/areas/planner.md`), а не запрос. Здесь оно записано один раз
 * числами и чистыми функциями, поэтому его можно перечитать глазами, применить к
 * любому дню и не тащить в SQL арифметику, которую потом невозможно проверить.
 *
 * **Что такое интенсивность.** Единица измерения — «балл усилия»: сколько
 * осмысленных действий ученик сделал за календарный день. Это **не оценка**
 * (`rating` FSRS, `correct` упражнения, `success` отработки в веса не входят
 * вовсе): ошибочный ответ — тоже работа, и наказывать за него в метрике
 * «сколько я занимался» нельзя (D29: интерфейс не «кричит» о слабых местах).
 *
 * **Веса** (почему именно такие):
 *  - повторение карточки `self`/`choice` — `1` балл: одно узнавание слова,
 *    десяток секунд работы;
 *  - повторение `production` («своими словами», D26) — `3` балла: ученик пишет
 *    определение сам, а модель его оценивает, — это в разы дольше и дороже;
 *  - задание упражнения — `2` балла: слово нужно применить в предложении (не
 *    узнать, а собрать/вписать);
 *  - попытка отработки (`drill_attempts`) — `2` балла за попытку целиком (одна
 *    строка = один заход по теме из пяти заданий);
 *  - попытка учебникового упражнения (`textbook_attempts`, D32) — `2` балла за
 *    попытку целиком: как отработка, она — осмысленный заход с проверкой
 *    ответов. Модуль тот же `exercises` (упражнения — один раздел);
 *  - попытка сценария конструктора (`scenario_attempts`, D32/10.3) — `3` балла
 *    за попытку целиком: три шага (подстановка, выбор чанков, ввод чанков с
 *    проверкой моделью) — дольше и весомее учебникового упражнения. Модуль тот
 *    же `exercises`;
 *  - сообщение ученика в занятии — `1` балл (реплика репетитора не считается:
 *    она не его работа);
 *  - сочинение в статусе `submitted`/`reviewed` — `0.15` за слово (≈15 баллов за
 *    100 слов: сопоставимо с сессией повторения). Черновик и `failed` не считаются:
 *    пока текст не отправлен, работа не завершена;
 *  - дочитанная глава книги (`reading_events`, этап 9) — `2` балла: одна глава —
 *    это осмысленный кусок текста, сопоставимый с заходом отработки или
 *    заданием упражнения. Понимание прочитанного в вес не входит — балл за
 *    факт чтения, а не за оценку.
 *
 * **Границы сочинения.** Снизу — `ESSAY_MIN_POINTS` (3 балла, ≈20 слов): даже
 * короткое отправленное сочинение — это написанный текст, и «ноль» здесь
 * выглядел бы поломкой. Сверху — `ESSAY_MAX_POINTS` (30 баллов, ≈200 слов):
 * дальше длина перестаёт означать «больше занимался», а один длинный текст не
 * должен перевешивать неделю коротких занятий.
 *
 * **Календарные дни** — строки `YYYY-MM-DD` (их отдают SQL-агрегаты, см.
 * `planner.service.ts`). Арифметика над ними идёт в UTC-полночь: это «день, а не
 * момент времени», поэтому ни серверная, ни браузерная зона сюда не вмешиваются
 * (тот же приём, что в `apps/frontend/app/utils/datetime.ts`).
 */

/** Модули, по которым учитывается активность (фиксированный список API). */
export type PlannerModule = 'cards' | 'exercises' | 'essays' | 'chat' | 'drills' | 'reading';

/** Все модули в порядке показа (он же список для валидации `POST /time`). */
export const PLANNER_MODULES: readonly PlannerModule[] = [
  'cards',
  'exercises',
  'essays',
  'chat',
  'drills',
  'reading',
];

/** Модули, между которыми делится целевой микс (`planner.mix` в настройках). */
export type PlannerMixModule = 'cards' | 'exercises' | 'essays' | 'chat' | 'reading';

/** Порядок модулей микса (он же порядок полей в форме цели). */
export const PLANNER_MIX_MODULES: readonly PlannerMixModule[] = [
  'cards',
  'exercises',
  'essays',
  'chat',
  'reading',
];

/** Баллы за повторение карточки по сценарию ответа (`reviews.mode`). */
export const REVIEW_POINTS: Readonly<Record<string, number>> = {
  self: 1,
  choice: 1,
  production: 3,
};

/** Баллы за один ответ в упражнении (`exercise_attempts` — строка на задание). */
export const EXERCISE_ITEM_POINTS = 2;

/** Баллы за одну попытку мини-отработки (`drill_attempts` — строка на заход). */
export const DRILL_ATTEMPT_POINTS = 2;

/**
 * Баллы за одну попытку учебникового упражнения (`textbook_attempts`, D32).
 *
 * Считается за попытку **целиком**, а не за пропуск: упражнение из Мёрфи — это
 * один заход (как отработка), вклад идёт в тот же модуль `exercises`.
 */
export const TEXTBOOK_ATTEMPT_POINTS = 2;

/**
 * Баллы за одну попытку сценария конструктора (`scenario_attempts`, D32/10.3).
 *
 * Считается за попытку целиком: три шага (подстановка слов, выбор незнакомых
 * чанков, ввод чанков с точной/семантической проверкой) — дольше учебникового
 * упражнения, поэтому 3 балла. Модуль тот же `exercises`.
 */
export const SCENARIO_ATTEMPT_POINTS = 3;

/** Баллы за одно сообщение ученика в занятии (`session_messages.role = 'user'`). */
export const CHAT_MESSAGE_POINTS = 1;

/** Баллы за дочитанную главу книги (`reading_events` — строка на переход главы). */
export const READING_CHAPTER_POINTS = 2;

/** Баллы за одно слово отправленного сочинения (`0.15` → 15 баллов за 100 слов). */
export const ESSAY_POINT_PER_WORD = 0.15;

/** Пол сочинения: ≈20 слов — оценка «текст написан» (см. шапку файла). */
export const ESSAY_MIN_POINTS = 3;

/** Потолок сочинения: ≈200 слов — длиннее не значит «больше занимался». */
export const ESSAY_MAX_POINTS = 30;

/** Сырые счётчики одного дня — то, что отдают SQL-агрегаты (без арифметики). */
export interface PlannerDayCounts {
  /** `reviews`: сколько повторений было в каждом сценарии (`mode → count`). */
  reviewsByMode: Record<string, number>;
  /** `exercise_attempts`: сколько заданий отвечено. */
  exerciseItems: number;
  /** `drill_attempts`: сколько попыток отработок записано. */
  drillAttempts: number;
  /** `textbook_attempts`: сколько попыток учебниковых упражнений записано. */
  textbookAttempts: number;
  /** `scenario_attempts`: сколько попыток сценариев конструктора записано. */
  scenarioAttempts: number;
  /** `session_messages` с `role = 'user'`: сколько реплик написал ученик. */
  chatMessages: number;
  /** `essays` в статусе `submitted`/`reviewed`: сумма `word_count`. */
  essayWords: number;
  /** `reading_events`: сколько глав дочитано (переходов вперёд по книге). */
  readingChapters: number;
}

/** Интенсивность дня: сумма баллов и та же сумма в разрезе модулей. */
export interface PlannerDayIntensity {
  intensity: number;
  byModule: Record<PlannerModule, number>;
}

/** Пустые счётчики дня (для дней без активности). */
export function emptyDayCounts(): PlannerDayCounts {
  return {
    reviewsByMode: {},
    exerciseItems: 0,
    drillAttempts: 0,
    textbookAttempts: 0,
    scenarioAttempts: 0,
    chatMessages: 0,
    essayWords: 0,
    readingChapters: 0,
  };
}

/** Нули по модулям — база для `byModule` дня без активности. */
export function emptyByModule(): Record<PlannerModule, number> {
  return { cards: 0, exercises: 0, essays: 0, chat: 0, drills: 0, reading: 0 };
}

/**
 * Округление интенсивности до десятых.
 *
 * Дробные баллы даёт только сочинение (`0.15` за слово), а `0.15 × 14` в
 * двоичной арифметике — это `2.0999999999999996`. В API и в интерфейсе такие
 * хвосты читались бы как баг, поэтому округляем один раз здесь, а не на клиенте.
 */
export function roundIntensity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

/** Баллы за повторения карточек: сумма весов по сценариям ответа. */
export function reviewPoints(reviewsByMode: Record<string, number>): number {
  let total = 0;
  for (const [mode, count] of Object.entries(reviewsByMode)) {
    const points = REVIEW_POINTS[mode] ?? REVIEW_POINTS.self;
    total += points * (Number.isFinite(count) ? count : 0);
  }
  return total;
}

/**
 * Баллы за сочинение: `0.15` за слово с полом и потолком (см. шапку файла).
 *
 * Ноль слов — ноль баллов: пустой текст (бывает у легаси-сочинений и у
 * `failed`-разбора) не активность, и пол к нему применять нельзя.
 */
export function essayPoints(words: number): number {
  if (!Number.isFinite(words) || words <= 0) return 0;
  const raw = words * ESSAY_POINT_PER_WORD;
  return Math.min(ESSAY_MAX_POINTS, Math.max(ESSAY_MIN_POINTS, raw));
}

/** Интенсивность дня из его счётчиков (вес не зависит от правильности ответа). */
export function dayIntensity(counts: PlannerDayCounts): PlannerDayIntensity {
  const cards = reviewPoints(counts.reviewsByMode);
  const exercises =
    counts.exerciseItems * EXERCISE_ITEM_POINTS +
    counts.textbookAttempts * TEXTBOOK_ATTEMPT_POINTS +
    (counts.scenarioAttempts ?? 0) * SCENARIO_ATTEMPT_POINTS;
  const essays = essayPoints(counts.essayWords);
  const chat = counts.chatMessages * CHAT_MESSAGE_POINTS;
  const drills = counts.drillAttempts * DRILL_ATTEMPT_POINTS;
  const reading = counts.readingChapters * READING_CHAPTER_POINTS;

  return {
    intensity: roundIntensity(cards + exercises + essays + chat + drills + reading),
    byModule: {
      cards: roundIntensity(cards),
      exercises: roundIntensity(exercises),
      essays: roundIntensity(essays),
      chat: roundIntensity(chat),
      drills: roundIntensity(drills),
      reading: roundIntensity(reading),
    },
  };
}

/* ───────────────────────── календарные дни ───────────────────────── */

/** Полночь UTC для `YYYY-MM-DD` (мс) или `null`, если строка не дата. */
function dateToUtcMs(date: string): number | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!parts) return null;
  return Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
}

/** `YYYY-MM-DD` из миллисекунд UTC-полуночи. */
function utcMsToDate(ms: number): string {
  const d = new Date(ms);
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${month}-${day}`;
}

/** Сдвиг календарного дня на `delta` суток (`-6`, `+1`, …). */
export function addDays(date: string, delta: number): string {
  const ms = dateToUtcMs(date);
  if (ms === null) return date;
  return utcMsToDate(ms + delta * 86_400_000);
}

/** Сколько суток между двумя `YYYY-MM-DD` (`to − from`); `NaN` — не разобрали. */
export function diffDays(from: string, to: string): number {
  const start = dateToUtcMs(from);
  const end = dateToUtcMs(to);
  if (start === null || end === null) return NaN;
  return Math.round((end - start) / 86_400_000);
}

/**
 * Ровно `count` дней по возрастанию даты, заканчивая `today`.
 *
 * Недельная витрина «Плана»: пустые дни должны быть в ответе (`intensity: 0`), а
 * не отсутствовать — иначе график «схлопывается» и столбики съезжают.
 */
export function lastDates(today: string, count: number): string[] {
  const days: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    days.push(addDays(today, -offset));
  }
  return days;
}

/* ───────────────────────── серия и пропуски ───────────────────────── */

/**
 * Серия дней подряд с активностью, заканчивающаяся сегодня или вчера.
 *
 * Пока сегодняшней активности нет, вчерашняя серия не рвётся: день ещё не
 * закончился, и обнулять счёт утром было бы нечестно (то же правило у
 * `AppOpensService`, но здесь считаются **занятия**, а не открытия, — D25 не
 * ломаем).
 */
export function computeStreak(activeDays: Iterable<string>, today: string): number {
  const days = activeDays instanceof Set ? (activeDays as Set<string>) : new Set(activeDays);
  if (days.size === 0) return 0;

  let cursor = days.has(today) ? today : addDays(today, -1);
  if (!days.has(cursor)) return 0;

  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/**
 * Полных дней без активности до сегодня.
 *
 * Окно — от первого дня с активностью до вчера включительно (сегодня ещё не
 * полный день, его не считаем). Если активности не было никогда — `0`: это не
 * «сто дней прогулов», а «считать нечего». Так же устроен ответ, когда первая
 * активность случилась сегодня.
 */
export function computeDaysWithoutStudy(activeDays: Iterable<string>, today: string): number {
  const days = [...new Set(activeDays)].sort();
  if (days.length === 0) return 0;

  const first = days[0];
  const yesterday = addDays(today, -1);
  const total = diffDays(first, yesterday) + 1;
  if (!Number.isFinite(total) || total <= 0) return 0;

  const activeInWindow = days.filter((day) => day >= first && day <= yesterday).length;
  return Math.max(0, total - activeInWindow);
}
