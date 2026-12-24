/**
 * Типы и подписи потока упражнений — режим «Упражнения» в «Карточках»
 * (`pages/cards/index.vue` → `components/exercises/ExerciseFlow.vue`; до шага 10.1 — экран `/exercises`).
 *
 * Повторяют контракт бэкенда (`apps/backend/src/exercises/exercises.recipes.ts`
 * и `exercises.service.ts`): дневной набор заданий по рецептам и разбор попытки.
 *
 * **Правильных ответов в задании нет** — `prompt`/`steps` несут только то, что
 * видит ученик, а эталон приходит в ответе `POST /api/exercises/attempt` уже
 * после ответа. Поэтому локальной проверки на клиенте не существует: сервер
 * сравнивает мягко (`isStepCorrect`), экран показывает вердикт и эталон.
 *
 * Попытка отправляется **одним запросом в конце набора** (`attemptId` — один на
 * прохождение): `POST /attempt` идемпотентна по `attemptId`, поэтому повторная
 * отправка после обрыва связи возвращает уже записанный разбор и не плодит
 * строки в `exercise_attempts`. Отправка «по одному ответу» с тем же
 * `attemptId` невозможна: повторный запрос вернул бы разбор первого ответа и
 * проигнорировал новые.
 */

/** Набор примитивов отрисовки (D22) — ровно как `EXERCISE_RENDERERS` в API. */
export const EXERCISE_RENDERERS = ['mask', 'choice', 'typing', 'order'] as const;
export type ExerciseRenderer = (typeof EXERCISE_RENDERERS)[number];

/** Подписи примитивов — метка-надзаголовок в карточке задания. */
export const EXERCISE_RENDERER_LABELS: Record<ExerciseRenderer, string> = {
  mask: 'Пропуск в предложении',
  choice: 'Выбор варианта',
  typing: 'Ввод ответа',
  order: 'Перестановка слов',
};

/** Предел длины ответа — как `EXERCISE_ANSWER_MAX` в API (символы). */
export const EXERCISE_ANSWER_MAX = 300;

/** То, что видит экран в `prompt` задания (правильного ответа здесь нет). */
export interface ExerciseItemPrompt {
  /** Текст предложения до пропуска (`mask`). */
  before?: string;
  /** Текст предложения после пропуска (`mask`). */
  after?: string;
  /** Вопрос задания (перевод RU→EN или подпись для ввода). */
  question?: string;
  /** Варианты ответа (перемешаны; `choice` и `mask` с выбором). */
  options?: string[];
  /** Слова предложения в перемешанном порядке (`order`). */
  words?: string[];
  /** Подсказка — перевод лексемы (само слово в подсказку не попадает). */
  hint?: string;
}

/** Шаг задания в API: рендерер + prompt, без эталона. */
export interface ExerciseStepView {
  renderer: ExerciseRenderer;
  prompt: ExerciseItemPrompt;
}

/** Задание в `GET /api/exercises/daily`. */
export interface ExerciseItem {
  /** Идентификатор задания (uuid), стабилен в рамках дня. */
  itemId: string;
  /** Ключ рецепта из `exercise_recipes`. */
  recipeKey: string;
  /** Примитив отрисовки (первый шаг рецепта). */
  renderer: ExerciseRenderer;
  /** Лексема, на которой собрано задание. */
  lexemeId: number;
  /** `prompt` первого шага — короткий доступ для одношаговых рецептов. */
  prompt: ExerciseItemPrompt;
  /** Все шаги рецепта (v1 — один шаг). */
  steps: ExerciseStepView[];
}

/** Ответ `GET /api/exercises/daily`. */
export interface ExerciseDailySet {
  /** Дата набора `YYYY-MM-DD` (Москва) — по ней же набор пересобирается в попытке. */
  date: string;
  /** Лексики нет — упражнений не будет (это не ошибка). */
  reason?: 'no_lexemes';
  /** Задания дня, ≤ 10; правильных ответов в них нет. */
  items: ExerciseItem[];
}

/** Один ответ ученика в теле `POST /api/exercises/attempt`. */
export interface ExerciseAnswerPayload {
  itemId: string;
  /** Пустая строка — «пропустил»: сервер посчитает ответ неверным, а не 400. */
  answer: string;
}

/** Разбор одного задания: верно ли и что было правильным. */
export interface ExerciseAnswerResult {
  itemId: string;
  correct: boolean;
  /** Эталон — показывается только после проверки. */
  expected: string;
}

/** Ответ `POST /api/exercises/attempt`. */
export interface ExerciseAttemptResult {
  /** Порядок разбора повторяет порядок ответов (и заданий в наборе). */
  results: ExerciseAnswerResult[];
  correct: number;
  total: number;
  /** Процент верных 0..100 — для полосы прогресса. */
  percent: number;
}

/** Нейтральная подсказка к низкому проценту — без «провала» и красных двоек. */
export const EXERCISE_LOW_SCORE_HINT =
  'Не всё получилось с первого раза — это нормально. Задания собираются из ваших слов, и они вернутся в карточках и в следующих наборах; можно пройти набор ещё раз.';

/** Защита от мусора в `renderer`: экран рисует только известные примитивы. */
export function isExerciseRenderer(value: unknown): value is ExerciseRenderer {
  return typeof value === 'string' && (EXERCISE_RENDERERS as readonly string[]).includes(value);
}

/**
 * `prompt` задания с запасным путём через `steps[0]`: в v1 они совпадают, но
 * экран не должен падать, если многошаговый рецепт отдаст задание без
 * короткого доступа.
 */
export function exercisePromptOf(item: ExerciseItem): ExerciseItemPrompt {
  return item.prompt ?? item.steps?.[0]?.prompt ?? {};
}

/** Число слов в ответе перестановки (пустые пробелы не считаются). */
export function orderAnswerWords(answer: string): string[] {
  return answer.split(' ').filter(Boolean);
}

/**
 * Можно ли уже проверять ответ: «Проверить» активна только когда ответ есть
 * (`choice`/`typing`/`mask`), а для `order` — когда расставлены **все** слова.
 */
export function isExerciseAnswerReady(
  renderer: ExerciseRenderer,
  prompt: ExerciseItemPrompt,
  answer: string,
): boolean {
  if (renderer === 'order') {
    const words = prompt.words ?? [];
    return words.length > 0 && orderAnswerWords(answer).length === words.length;
  }
  return answer.trim().length > 0;
}

/**
 * Короткий итог набора словами (заголовок блока «Итог»). Нейтрально: даже при
 * низком проценте это не «провал», а «есть что повторить».
 */
export function exerciseVerdict(percent: number): string {
  if (percent >= 100) return 'Все ответы верные';
  if (percent >= 60) return 'Набор пройден';
  return 'Набор пройден — есть что повторить';
}

/**
 * `attemptId` прохождения — uuid, который выдаёт клиент (его ждёт DTO попытки).
 * Генерируется один раз на прохождение: по нему `POST /attempt` идемпотентна,
 * поэтому повторная отправка после обрыва связи не создаёт дублей в
 * `exercise_attempts`.
 */
export function newAttemptId(): string {
  const cryptoApi = globalThis.crypto;

  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();

  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }

  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}
