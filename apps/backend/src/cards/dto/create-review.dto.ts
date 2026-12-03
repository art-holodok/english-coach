import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Min } from 'class-validator';

/** Оценка FSRS, которую присылает экран повторения. */
export const REVIEW_RATINGS = ['again', 'hard', 'good', 'easy'] as const;
export type ReviewRating = (typeof REVIEW_RATINGS)[number];

/** Сценарий ответа: сам себя оценил (`self`) или выбрал вариант (`choice`). */
export const REVIEW_MODES = ['self', 'choice'] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];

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
  @IsIn(REVIEW_MODES, { message: 'mode должен быть self | choice' })
  mode?: ReviewMode;
}
