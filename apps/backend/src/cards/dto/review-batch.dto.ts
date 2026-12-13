import { BadRequestException } from '@nestjs/common';
import { Transform, Type, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Min,
  ValidateNested,
  validate,
  type ValidationError,
} from 'class-validator';
import {
  REVIEW_RATINGS,
  trimValue,
  type ReviewRating,
} from './create-review.dto';

/**
 * Сколько офлайн-событий принимает одна пачка.
 *
 * Ровно столько же, сколько карточек в очереди (`QUEUE_LIMIT`): больше одного
 * дня узнавания в outbox не накопится, а лимит держит и запрос, и транзакцию
 * предсказуемыми по времени.
 */
export const REVIEW_BATCH_LIMIT = 50;

/**
 * Сценарии ответа, которые возможны **без сети** (D23/D26).
 *
 * Только узнавание: самооценка и выбор варианта. Продукция требует оценщика
 * (LLM) — она остаётся онлайновым сценарием, поэтому `production` в пачке
 * отклоняется валидацией, а не «тихо» превращается в самооценку.
 */
export const BATCH_REVIEW_MODES = ['self', 'choice'] as const;

/**
 * Одно офлайн-событие из outbox: то же, что `POST /api/reviews`, плюс
 * `clientEventId` (обязателен — без него нет идемпотентности) и `answeredAt`
 * (когда владелец ответил на самом деле, а не когда событие доехало).
 */
export class ReviewBatchEventDto {
  @Transform(trimValue)
  @IsUUID('all', { message: 'clientEventId должен быть uuid' })
  clientEventId: string;

  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'cardId должен быть целым числом' })
  @Min(1, { message: 'cardId должен быть положительным' })
  cardId: number;

  @IsIn(REVIEW_RATINGS, { message: 'rating должен быть again | hard | good | easy' })
  rating: ReviewRating;

  @IsOptional()
  @IsIn(BATCH_REVIEW_MODES, {
    message: 'mode в офлайн-пачке должен быть self | choice (продукция — только онлайн)',
  })
  mode?: (typeof BATCH_REVIEW_MODES)[number];

  /**
   * Момент ответа офлайн (ISO). По нему пишется `reviews.reviewed_at`: оценка,
   * сделанная вчера в метро, не должна считаться сегодняшней. Будущее время
   * отбрасывается сервером (часы устройства врут) — см. `applyBatch()`.
   */
  @IsOptional()
  @IsISO8601({}, { message: 'answeredAt должен быть датой ISO' })
  answeredAt?: string;
}

/**
 * Тело `POST /api/reviews/batch`.
 *
 * Принимаем две формы, чтобы клиенту не приходилось помнить мелочь:
 *   - массив событий — `[{ clientEventId, cardId, rating, mode, answeredAt }, …]`;
 *   - обёртку — `{ events: [ … ] }` (удобно, если позже появятся общие поля).
 *
 * Обе формы приводятся к `{ events }` в `parseReviewBatch()`.
 */
export class ReviewBatchDto {
  @IsArray({ message: 'events должен быть массивом' })
  @ArrayMinSize(1, { message: 'в пачке должно быть хотя бы одно событие' })
  @ArrayMaxSize(REVIEW_BATCH_LIMIT, {
    message: `в пачке не может быть больше ${REVIEW_BATCH_LIMIT} событий`,
  })
  @ValidateNested({ each: true })
  @Type(() => ReviewBatchEventDto)
  events: ReviewBatchEventDto[];
}

/**
 * Тело пачки → проверенный DTO.
 *
 * Глобальный `ValidationPipe` здесь не участвует: у ручки параметр объявлен как
 * `unknown` (тело — либо массив, либо объект), а глобальный пайп превратил бы
 * массив в «пустой DTO». Поэтому нормализуем форму сами и валидируем тот же
 * `ReviewBatchDto` обычным `class-validator` — правила остаются декларативными,
 * а текст ошибки получается по-русски и с путём до поля (`events[0].rating`).
 */
export async function parseReviewBatch(body: unknown): Promise<ReviewBatchDto> {
  const normalized = Array.isArray(body) ? { events: body } : body;
  const dto = plainToInstance(ReviewBatchDto, (normalized ?? {}) as object);
  const errors = await validate(dto, { whitelist: true });

  if (errors.length > 0) {
    throw new BadRequestException({
      code: 'invalid_batch',
      message: `Пачку событий не удалось прочитать: ${errorMessages(errors).join('; ')}`,
    });
  }

  return dto;
}

/** Сообщения валидации плоским списком, с путём до поля (вложенные — рекурсивно). */
function errorMessages(errors: ValidationError[], prefix = ''): string[] {
  const messages: string[] = [];

  for (const error of errors) {
    const path = error.property.match(/^\d+$/)
      ? `${prefix}[${error.property}]`
      : [prefix, error.property].filter(Boolean).join('.');

    for (const message of Object.values(error.constraints ?? {})) {
      messages.push(`${path}: ${message}`);
    }

    if (error.children?.length) {
      messages.push(...errorMessages(error.children, path));
    }
  }

  return messages;
}
