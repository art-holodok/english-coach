import { Transform } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * Query `GET /api/lexemes`.
 *
 * Список листается порциями: словарь растёт вместе с чтением, и тянуть все
 * слова на каждый заход в читалку не нужно.
 */
export class ListLexemesQueryDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'limit должен быть целым числом' })
  @Min(1, { message: 'limit не может быть меньше 1' })
  @Max(200, { message: 'limit не может быть больше 200' })
  limit?: number;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'offset должен быть целым числом' })
  @Min(0, { message: 'offset не может быть отрицательным' })
  offset?: number;
}
