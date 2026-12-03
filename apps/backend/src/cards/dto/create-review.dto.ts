import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

/** Оценка FSRS, которую присылает экран повторения. */
export const REVIEW_RATINGS = ['again', 'hard', 'good', 'easy'] as const;
export type ReviewRating = (typeof REVIEW_RATINGS)[number];

/**
 * Сценарий ответа: сам себя оценил (`self`), выбрал вариант (`choice`) или
 * написал определение своими словами (`production`, D26).
 *
 * `production` пока принимает оценку от клиента (как `self`), но его `answer`
 * уходит в фоновый разбор ошибок (D29) — оценка продукции моделью (Zod
 * `{ fsrs_rating, closeness, errors, feedback }`) приедет вместе с экраном
 * продуктивного повторения.
 */
export const REVIEW_MODES = ['self', 'choice', 'production'] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];

/** Предел письменного ответа в продукции (символы). */
export const REVIEW_ANSWER_MAX = 2000;

/**
 * Тело `POST /api/reviews` — оценка карточки.
 *
 * Оценку считает клиент по кнопке (в режиме `choice` — из правильности выбора),
 * сервер применяет её в FSRS. Неизвестная оценка — 400, а не «тихо good»:
 * иначе опечатка в клиенте испортит расписание карточки.
 */
export class CreateReviewDto {
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'cardId должен быть целым числом' })
  @Min(1, { message: 'cardId должен быть положительным' })
  cardId: number;

  @IsIn(REVIEW_RATINGS, { message: 'rating должен быть again | hard | good | easy' })
  rating: ReviewRating;

  @IsOptional()
  @IsIn(REVIEW_MODES, { message: 'mode должен быть self | choice | production' })
  mode?: ReviewMode;

  /**
   * Письменный ответ в продуктивном режиме (`mode = 'production'`): «дай
   * определение слова своими словами». Уходит в фоновый разбор ошибок и в
   * журнал `error_events` (D26 → D29) — поэтому ограничен по длине.
   */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'answer должен быть строкой' })
  @MaxLength(REVIEW_ANSWER_MAX, { message: `answer длиннее ${REVIEW_ANSWER_MAX} символов` })
  answer?: string;
}
