/**
 * Типы и подписи экрана повторения (`/cards`).
 *
 * Повторяют ответы бэкенда (`apps/backend/src/cards/cards.service.ts`,
 * `settings/settings.service.ts`): очередь дня, оценка карточки, настройки.
 * Никакой логики FSRS на клиенте нет — интервалы под кнопками приходят готовыми
 * строками с сервера (иначе SSR и браузер разойдутся в часовых поясах).
 */
import { emptyPlannerGoal, type PlannerGoal } from '~/utils/planner';

/** Оценка FSRS. */
export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

/**
 * Сценарий ответа: сам себя оценил, выбрал вариант или написал определение
 * своими словами (`production`, D26).
 */
export type ReviewMode = 'self' | 'choice' | 'production';

/** Предел письменного ответа в продукции (символы) — как `REVIEW_ANSWER_MAX` в API. */
export const REVIEW_ANSWER_MAX = 2000;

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
  /** Дневной лимит продуктивных карточек (из настроек, `0` — выключено). */
  productionPerDay: number;
  /** Сколько продуктивных карточек ещё можно оценить сегодня. */
  productionRemaining: number;
}

/**
 * Откуда экран взял очередь (D23).
 *
 * `server` — обычный ответ `GET /api/cards/queue`; `snapshot` — офлайн-снимок из
 * IndexedDB (сети нет); `missing` — сети нет, а снимка ещё не было (первый заход
 * офлайн). Сервер это поле не отдаёт — его ставит экран.
 */
export type CardsQueueSource = 'server' | 'snapshot' | 'missing';

/** Ответ `GET /api/cards/queue`. */
export interface CardsQueue extends DayCounters {
  /** Ближайшее будущее повторение (ISO) — для пустого экрана. */
  nextDueAt: string | null;
  cards: QueueCard[];
  /** Источник данных на экране (офлайн-снимок, сеть). Сервер поле не присылает. */
  source?: CardsQueueSource;
}

/**
 * Ошибка письма, найденную моделью в ответе владельца (D26/D29).
 *
 * `excerpt` — дословный кусок **из ответа владельца** (сервер его вырезает из
 * текста, а не берёт из фантазии модели), `topicCode` — код из справочника тем
 * (`GET /api/progress/topics` даёт подписи по-русски).
 */
export interface ProductionErrorHit {
  topicCode: string;
  excerpt: string;
  correction: string;
  confidence: number;
}

/**
 * Ответ `POST /api/reviews/production` — **предложение** модели по смыслу.
 *
 * Ручка ничего не пишет: `suggestedRating` — то, что владелец подтвердит или
 * переоценит; `closeness` (0..1) на экране переводится в слова
 * (`closenessLabel`) — цифра «0,62» владельцу ничего не говорит.
 */
export interface ProductionGrade {
  suggestedRating: ReviewRating;
  closeness: number;
  feedback: string;
  errors: ProductionErrorHit[];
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

/**
 * Модель каталога LLM — то, что сервер отдаёт в `settings.llm.catalog`.
 *
 * Своей копии каталога на фронтенде нет (`apps/backend/src/llm/llm-catalog.ts` —
 * единственный источник): список приходит в ответе `GET /api/settings`, поэтому
 * «пять моделей» не расходятся между сервером и селектором. `supportsJson` —
 * модель умеет строгий JSON; такие можно ставить «мозгом программы».
 */
export interface LlmCatalogModel {
  id: string;
  label: string;
  note: string;
  supportsJson: boolean;
}

/**
 * Модели, выбранные владельцем.
 *
 * `brain` — «мозг программы» (разбор ошибок, извлечение лексики), `chat` —
 * общение и задания (занятия). `catalog` — варианты выбора, только чтение:
 * сервер сам проверяет id, платность и поддержку JSON.
 */
export interface LlmSettings {
  brain: string;
  chat: string;
  catalog: LlmCatalogModel[];
}

/**
 * Ответ `GET/PATCH /api/settings` — один тип на все экраны.
 *
 * Им пользуются и `/cards` (дневной лимит), и чат (режим «Разбор»), и `/settings`
 * (все разделы сразу). Второй такой же тип заводить не надо: сервер всегда
 * отдаёт полный объект.
 */
export interface AppSettings {
  cards: {
    newPerDay: number;
  };
  chat: {
    /** `true` — «Разбор», `false` — «Свободный разговор» (D29). */
    coaching: boolean;
  };
  /** Служебные отметки отработок — правит только сервер. */
  drills: {
    last: Record<string, string>;
  };
  llm: LlmSettings;
  /** Цель «Плана» (этап 8.1): секция `planner`, правится `PATCH /api/planner/goal`. */
  planner: PlannerGoal;
  /**
   * Голос (этапы 12.2/12.3): скорость речи 0.7..1.3 с шагом 0.05 и стоп-слова
   * голосового режима (≤20 фраз, каждая ≤40 символов).
   */
  speech: {
    ttsSpeed: number;
    stopWords: string[];
  };
}

/** Дефолтные стоп-слова — зеркало сервера и `utils/speech.ts`. */
const DEFAULT_STOP_WORDS = [
  'stop',
  'done',
  "that's all",
  'finished',
  'стоп',
  'готово',
  'хватит',
  'всё',
];

/** Настройки до загрузки с сервера: значения по умолчанию, каталог пуст. */
export function emptySettings(): AppSettings {
  return {
    cards: { newPerDay: 10 },
    chat: { coaching: true },
    drills: { last: {} },
    llm: { brain: '', chat: '', catalog: [] },
    planner: emptyPlannerGoal(),
    speech: { ttsSpeed: 1, stopWords: [...DEFAULT_STOP_WORDS] },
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
 * Близость ответа по смыслу — словами, а не числом.
 *
 * Порогов три, по той же шкале, что у оценки модели (0 — совсем не про то,
 * 1 — полностью верно): «по смыслу верно» ≥ 0.75, «частично верно» ≥ 0.4,
 * иначе «не про то». Владельцу показываем фразу: «0.62» ничего не объясняет.
 */
export function closenessLabel(closeness: number): string {
  if (!Number.isFinite(closeness)) return 'без оценки';
  if (closeness >= 0.75) return 'по смыслу верно';
  if (closeness >= 0.4) return 'частично верно';
  return 'не про то';
}

/** Роль цвета для бейджа близости: та же шкала, что `closenessLabel`. */
export function closenessColor(closeness: number): 'success' | 'warning' | 'error' | 'neutral' {
  if (!Number.isFinite(closeness)) return 'neutral';
  if (closeness >= 0.75) return 'success';
  if (closeness >= 0.4) return 'warning';
  return 'error';
}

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
  return {
    due: 0,
    newTotal: 0,
    newRemaining: 0,
    done: 0,
    newPerDay: 0,
    productionPerDay: 0,
    productionRemaining: 0,
    nextDueAt: null,
    cards: [],
  };
}
