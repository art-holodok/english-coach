import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** Статусы слова в списке (вычисляются из карточек, не хранятся в `lexemes`). */
export const LEXEME_STATUSES = ['new', 'learning', 'mature'] as const;
export type LexemeStatus = (typeof LEXEME_STATUSES)[number];

/** Источник слова: из книги или добавлено вручную. */
export const LEXEME_SOURCES = ['book', 'manual'] as const;
export type LexemeSource = (typeof LEXEME_SOURCES)[number];

/** Сортировка списка: свежие сверху, по алфавиту, по сроку повторения. */
export const LEXEME_SORTS = ['created', 'alpha', 'due'] as const;
export type LexemeSort = (typeof LEXEME_SORTS)[number];

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * Query `GET /api/lexemes`.
 *
 * Список листается порциями: словарь растёт вместе с чтением и ручным вводом.
 * `query` — подстрока по слову или переводу (регистронезависимо, `%`/`_`
 * экранируются в сервисе). `status`/`source`/`sort` — фильтры экрана
 * `/dictionary`; состояние фильтров живёт в query-параметрах URL, поэтому
 * список переживает перезагрузку и шарится ссылкой.
 */
export class ListLexemesQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'query должен быть строкой' })
  @MaxLength(120, { message: 'query длиннее 120 символов' })
  query?: string;

  @IsOptional()
  @IsIn(LEXEME_STATUSES, { message: 'status должен быть new | learning | mature' })
  status?: LexemeStatus;

  @IsOptional()
  @IsIn(LEXEME_SOURCES, { message: 'source должен быть book | manual' })
  source?: LexemeSource;

  @IsOptional()
  @IsIn(LEXEME_SORTS, { message: 'sort должен быть created | alpha | due' })
  sort?: LexemeSort;

  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value)))
  @IsInt({ message: 'limit должен быть целым числом' })
  @Min(1, { message: 'limit не может быть меньше 1' })
  @Max(200, { message: 'limit не может быть больше 200' })
  limit?: number;

  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value)))
  @IsInt({ message: 'offset должен быть целым числом' })
  @Min(0, { message: 'offset не может быть отрицательным' })
  offset?: number;
}
