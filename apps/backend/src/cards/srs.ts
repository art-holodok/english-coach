import {
  DefaultScheduler,
  Rating,
  State,
  type DefaultSchedulerCardInput,
  type Grade,
} from 'ts-fsrs';
import type { ReviewRating } from './dto/create-review.dto';

/**
 * Обёртка над планировщиком FSRS (`ts-fsrs` 6.x).
 *
 * Зачем отдельный файл: сервис карточек должен думать только о словах,
 * сроках и счётчиках, а не о том, как устроен планировщик. Здесь собрано всё,
 * что зависит от библиотеки:
 *
 *  - создание планировщика (модель FSRS, целевая удерживаемость);
 *  - сериализация состояния карточки в `cards.srs_json` и обратно;
 *  - перевод оценки API (`again|hard|good|easy`) в `Rating` библиотеки;
 *  - человеческие подписи интервалов под кнопками («через 10 мин», «через 3 дн»).
 *
 * Важно: `JSON.stringify` превращает `Date` в строку, поэтому при чтении даты
 * восстанавливаются в `Date`. Иначе FSRS получит строку и посчитает интервал от
 * `NaN` — карточка «залипнет» на месте.
 */
export type CardsScheduler = Awaited<ReturnType<typeof DefaultScheduler>>;

/**
 * Полное состояние карточки — ровно то, что принимают `preview()`/`review()`.
 *
 * `newCard()` возвращает «заготовку» без части полей модели (в объявлении
 * типов библиотеки), хотя в рантайме они там есть, — поэтому результат
 * `newCard()` приводится к этому типу один раз, в `deserializeSrsCard`.
 */
export type SrsCard = DefaultSchedulerCardInput;

/** Состояние карточки словами — как в `cards.state`. */
export type CardStateName = 'new' | 'learning' | 'review' | 'relearning';

/** Оценка API → оценка библиотеки. */
export const RATING_TO_GRADE: Record<ReviewRating, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

/** Оценка библиотеки → оценка API (для подписей кнопок). */
const GRADE_TO_RATING: Record<number, ReviewRating> = {
  [Rating.Again]: 'again',
  [Rating.Hard]: 'hard',
  [Rating.Good]: 'good',
  [Rating.Easy]: 'easy',
};

/** Числовое состояние библиотеки → слово для `cards.state`. */
const STATE_NAMES: Record<number, CardStateName> = {
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
};

/** Интервал под кнопкой оценки: что увидит владелец и что запишем в карточку. */
export interface ReviewOption {
  rating: ReviewRating;
  /** Когда карточка вернётся (ISO, UTC). */
  dueAt: string;
  /** Подпись под кнопкой: «через 10 мин», «через 3 дн». */
  label: string;
  /** Интервал планировщика в сутках (дробный — шаги обучения короче дня). */
  scheduledDays: number;
}

/**
 * Планировщик с настройками по умолчанию: FSRS-7 (модель по умолчанию в 6.x),
 * целевая удерживаемость 0.9, без случайного разброса интервалов.
 *
 * `DefaultScheduler()` асинхронный — создаём один раз на процесс и переиспользуем:
 * состояние карточек живёт в БД, планировщик состояния не хранит.
 */
export function createScheduler(): Promise<CardsScheduler> {
  return DefaultScheduler({
    desiredRetention: 0.9,
    enableFuzz: false,
  });
}

/**
 * Новая карточка планировщика на момент `now`.
 *
 * `stabilityFast` (память FSRS-7) библиотека заполняет в рантайме, но в типе
 * возврата `newCard()` этого поля нет — поэтому подставляем ноль явно. Без него
 * `review()` получает карточку, у которой часть модели «пустая», и первый же
 * пересчёт даёт NaN вместо интервала.
 */
export function newSrsCard(scheduler: CardsScheduler, now: Date): SrsCard {
  const card = scheduler.newCard({ now }) as unknown as SrsCard;
  return { stabilityFast: 0, ...card };
}

/**
 * Снимок карточки для `cards.srs_json` (даты становятся ISO-строками).
 *
 * Принимаем не только «входную» карточку, но и результат `review()`: в объявлении
 * типов библиотеки у него другой набор полей, а в JSON нужно сохранить всё.
 */
export function serializeSrsCard(card: object): string {
  return JSON.stringify(card);
}

/**
 * Восстанавливает карточку планировщика из `cards.srs_json`.
 *
 * Даты — обратно в `Date`. Нет снимка или он битый — считаем карточку новой,
 * отсчитывая состояние от момента её создания (а не от «сейчас»): так битые
 * данные не ломают расписание, а повторение идёт с начала.
 */
export function deserializeSrsCard(
  raw: string | null | undefined,
  createdAt: Date,
  scheduler: CardsScheduler,
): SrsCard {
  if (!raw) return newSrsCard(scheduler, createdAt);

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      ...parsed,
      dueAt: toDate(parsed.dueAt, createdAt),
      lastReviewAt: parsed.lastReviewAt ? toDate(parsed.lastReviewAt, createdAt) : null,
    } as SrsCard;
  } catch {
    return newSrsCard(scheduler, createdAt);
  }
}

/** Состояние карточки словами. */
export function stateName(state: number): CardStateName {
  return STATE_NAMES[state] ?? 'new';
}

/**
 * Интервалы для четырёх кнопок: `scheduler.preview()` считает все четыре
 * варианта оценки за один вызов, ничего не меняя в карточке.
 */
export function reviewOptions(
  scheduler: CardsScheduler,
  card: SrsCard,
  now: Date,
): ReviewOption[] {
  return [...scheduler.preview({ card, now })].map((item) => ({
    rating: GRADE_TO_RATING[item.grade] ?? 'good',
    dueAt: item.card.dueAt.toISOString(),
    label: formatInterval(item.card.dueAt, now),
    scheduledDays: Math.round((Number(item.card.scheduledDays) || 0) * 100) / 100,
  }));
}

/**
 * Подпись интервала по-русски: «меньше минуты», «через 10 мин», «через 3 дн».
 *
 * Считается на сервере и отдаётся готовой строкой: клиент не форматирует даты
 * (иначе SSR и браузер разойдутся в часовых поясах и гидрация поругается).
 */
export function formatInterval(dueAt: Date, now: Date): string {
  const minutes = Math.max(0, Math.round((dueAt.getTime() - now.getTime()) / 60_000));
  if (minutes < 1) return 'меньше минуты';
  if (minutes < 60) return `через ${minutes} мин`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `через ${hours} ч`;

  const days = Math.round(minutes / 1440);
  if (days < 30) return `через ${days} ${plural(days, 'день', 'дня', 'дней')}`;

  const months = Math.round(days / 30);
  if (months < 12) return `через ${months} ${plural(months, 'мес', 'мес', 'мес')}`;

  const years = Math.round(days / 365);
  return `через ${years} ${plural(years, 'год', 'года', 'лет')}`;
}

/** Русская форма после числа: 1 день / 2 дня / 5 дней. */
function plural(count: number, one: string, few: string, many: string): string {
  const rest100 = count % 100;
  const rest10 = count % 10;
  if (rest100 >= 11 && rest100 <= 14) return many;
  if (rest10 === 1) return one;
  if (rest10 >= 2 && rest10 <= 4) return few;
  return many;
}

/** Строка/число/Date → `Date`; битое значение заменяется запасной датой. */
function toDate(value: unknown, fallback: Date): Date {
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? fallback : date;
}
