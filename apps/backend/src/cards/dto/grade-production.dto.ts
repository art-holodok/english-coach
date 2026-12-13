import { Transform } from 'class-transformer';
import { IsInt, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { REVIEW_ANSWER_MAX } from './create-review.dto';

/**
 * Тело `POST /api/reviews/production` — «проверьте моё определение».
 *
 * Ручка только **предлагает** оценку: она ничего не пишет ни в FSRS, ни в
 * `reviews`. Итоговую оценку владелец ставит отдельным запросом
 * (`POST /api/reviews` с `mode = 'production'`), поэтому здесь нет ни оценки,
 * ни режима — их ещё нет.
 *
 * `cardId` — карточка, к которой относится ответ (нужна и для лимита дня, и для
 * того, чтобы в промпт ушло именно её слово с переводом и контекстом).
 */
export class GradeProductionDto {
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'cardId должен быть целым числом' })
  @Min(1, { message: 'cardId должен быть положительным' })
  cardId: number;

  /**
   * Определение слова своими словами. Пустой ответ оценивать нечего — это 400,
   * а не «again»: `again` ставится за неверный ответ, а не за отсутствие ответа.
   */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'answer должен быть строкой' })
  @MinLength(1, { message: 'answer пуст — напишите определение слова' })
  @MaxLength(REVIEW_ANSWER_MAX, { message: `answer длиннее ${REVIEW_ANSWER_MAX} символов` })
  answer: string;
}
