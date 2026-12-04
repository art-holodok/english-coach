/**
 * Типы и подписи экрана повторения (`/cards`).
 *
 * Повторяют ответы бэкенда (`apps/backend/src/cards/cards.service.ts`,
 * `settings/settings.service.ts`): очередь дня, оценка карточки, настройки.
 * Никакой логики FSRS на клиенте нет — интервалы под кнопками приходят готовыми
 * строками с сервера (иначе SSR и браузер разойдутся в часовых поясах).
 */

/** Оценка FSRS. */
export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

/** Сценарий ответа: сам себя оценил или выбрал вариант. */
export type ReviewMode = 'self' | 'choice';

/** Направление карточки: слово → перевод или перевод → слово. */
export type CardDirection = 'word_tr' | 'tr_word';

/** Контекстное слово на обороте карточки. */
export interface QueueLexeme {
  text: string;
  translation: string;
  context: string;
}

/** Интервал для кнопки оценки (считает сервер). */
export interface CardOption {
  rating: ReviewRating;
  /** Момент следующего показа (ISO, UTC). */
  dueAt: string;
  /** Подпись под кнопкой: «через 10 мин», «через 3 дня». */
  label: string;
  /** Интервал планировщика в сутках (дробный — шаги обучения короче дня). */
  scheduledDays: number;
}

/** Карточка в очереди повторения. */
export interface QueueCard {
  id: number;
  direction: CardDirection;
  /** Состояние FSRS словами: `new`, `learning`, `review`, `relearning`. */
  state: string;
  lexeme: QueueLexeme;
  /** Четыре варианта перевода; `null` — режим выбора недоступен для карточки. */
  choices: string[] | null;
  options: CardOption[];
}

/** Счётчики дня. */
export interface DayCounters {
  due: number;
  newTotal: number;
  newRemaining: number;
  done: number;
  newPerDay: number;
}

/** Ответ `GET /api/cards/queue`. */
export interface CardsQueue extends DayCounters {
  /** Ближайшее будущее повторение (ISO) — для пустого экрана. */
  nextDueAt: string | null;
  cards: QueueCard[];
}

/** Ответ `POST /api/reviews`. */
export interface ReviewResponse {
  card: {
    id: number;
    direction: CardDirection;
    state: string;
    dueAt: string | null;
  };
  review: {
    id: number;
    rating: ReviewRating;
    mode: ReviewMode;
    reviewedAt: string;
    elapsedDays: number;
  };
  /** `true` — оценка уже была записана в окне идемпотентности (двойной клик). */
  duplicate: boolean;
  counters: DayCounters;
}

/** Ответ `GET /api/settings`. */
export interface AppSettings {
  cards: {
    newPerDay: number;
  };
}

/** Порядок оценок — он же порядок клавиш `1–4`. */
export const REVIEW_RATINGS: ReviewRating[] = ['again', 'hard', 'good', 'easy'];

/** Надпись на кнопке оценки (как в Anki: узнаваемая владельцем). */
export const RATING_LABELS: Record<ReviewRating, string> = {
  again: 'Again',
  hard: 'Hard',
  good: 'Good',
  easy: 'Easy',
};

/** Пояснение к оценке по-русски — чтобы не гадать, что значит Hard. */
export const RATING_HINTS: Record<ReviewRating, string> = {
  again: 'не помню',
  hard: 'трудно',
  good: 'помню',
  easy: 'легко',
};

/** Роль цвета для кнопки оценки (семантика, не акцент экрана). */
export const RATING_COLORS: Record<ReviewRating, 'error' | 'warning' | 'success' | 'info'> = {
  again: 'error',
  hard: 'warning',
  good: 'success',
  easy: 'info',
};

/**
 * Лицо карточки.
 *
 * `word_tr` — слово, `tr_word` — перевод. В режиме выбора ответа вопрос всегда
 * «слово → перевод» (см. `choicePrompt`): варианты — переводы.
 */
export function cardFront(card: QueueCard): string {
  return card.direction === 'tr_word'
    ? card.lexeme.translation
    : card.lexeme.text;
}

/** Оборот карточки: что показываем после «Показать ответ». */
export function cardBack(card: QueueCard): string {
  return card.direction === 'tr_word'
    ? card.lexeme.text
    : card.lexeme.translation;
}

/** Надпись над лицом карточки. */
export function frontLabel(card: QueueCard): string {
  return card.direction === 'tr_word' ? 'Перевод' : 'Слово';
}

/** Надпись над оборотом карточки. */
export function backLabel(card: QueueCard): string {
  return card.direction === 'tr_word' ? 'Слово' : 'Перевод';
}

/** Вопрос режима выбора ответа: всегда слово. */
export function choicePrompt(card: QueueCard): string {
  return card.lexeme.text;
}

/**
 * Доступны ли для карточки варианты ответа. Нет переводов-дистракторов —
 * карточка остаётся в режиме самооценки (решает сервер, см. `choices`).
 */
export function hasChoices(card: QueueCard | null): boolean {
  return Boolean(card?.choices && card.choices.length === 4);
}

/** Правильный вариант в режиме выбора. */
export function correctChoice(card: QueueCard): string {
  return card.lexeme.translation.trim();
}

/**
 * Пустая очередь дня — значение по умолчанию для `useAsyncData`.
 *
 * Нужна главной: ей из очереди нужны только счётчики (`due`, `newRemaining`),
 * но ответ целиком приходит одним объектом, и до первого запроса у него должна
 * быть та же форма (иначе шаблон падал бы на `undefined`).
 */
export function emptyCardsQueue(): CardsQueue {
  return { due: 0, newTotal: 0, newRemaining: 0, done: 0, newPerDay: 0, nextDueAt: null, cards: [] };
}
