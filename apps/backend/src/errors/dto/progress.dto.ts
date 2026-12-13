import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DISTILL_TEXT_MAX } from '../distill.prompt';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

const toNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  return Number(value);
};

/** Пределы листания журнала ошибок. */
export const PROGRESS_ERRORS_DEFAULT_LIMIT = 20;
export const PROGRESS_ERRORS_MAX_LIMIT = 100;

/**
 * Query `GET /api/progress/errors` — фильтр по теме, периоду и листание.
 *
 * `sinceDays` — «только последние N дней» (фильтр периода в детали темы).
 * Считается на сервере, а не на клиенте: `Date.now()` в SSR и в браузере
 * расходятся, и список мог бы мигать при гидрации (`DESIGN.md` §8).
 */
export class ListErrorsQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'topic должен быть строкой' })
  @MaxLength(40, { message: 'topic длиннее 40 символов' })
  topic?: string;

  @IsOptional()
  @Transform(toNumber)
  @IsInt({ message: 'sinceDays должен быть целым числом' })
  @Min(1, { message: 'sinceDays не может быть меньше 1' })
  @Max(365, { message: 'sinceDays не может быть больше 365' })
  sinceDays?: number;

  @IsOptional()
  @Transform(toNumber)
  @IsInt({ message: 'limit должен быть целым числом' })
  @Min(1, { message: 'limit не может быть меньше 1' })
  @Max(PROGRESS_ERRORS_MAX_LIMIT, {
    message: `limit не может быть больше ${PROGRESS_ERRORS_MAX_LIMIT}`,
  })
  limit?: number;

  @IsOptional()
  @Transform(toNumber)
  @IsInt({ message: 'offset должен быть целым числом' })
  @Min(0, { message: 'offset не может быть отрицательным' })
  offset?: number;
}

/**
 * Тело `POST /api/progress/essay` — поставить разбор сочинения (легаси).
 *
 * Новый экран ходит через `POST /api/essays` + `/api/essays/:id/submit` (текст
 * теперь хранится в `essays`). Этот контракт оставлен для старых клиентов и
 * работает как раньше: текст попадает в `distill_jobs`, воркер разбирает его
 * фоном, ошибки — в журнал и статистику. Отличие одно: создаётся строка
 * `essays` с темой «Сочинение без темы» (`progress.controller.ts`).
 */
export class CreateEssayDistillDto {
  @Transform(trim)
  @IsString({ message: 'text должен быть строкой' })
  @MinLength(1, { message: 'Текст сочинения не может быть пустым' })
  @MaxLength(DISTILL_TEXT_MAX, { message: `Текст длиннее ${DISTILL_TEXT_MAX} символов` })
  text: string;
}
