import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** `true`/`false` из JSON или query-строки. */
const toBoolean = ({ value }: { value: unknown }) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (text === 'true' || text === '1') return true;
    if (text === 'false' || text === '0') return false;
  }
  return value;
};

const toNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  return Number(value);
};

/** Пределы сообщения и заголовка — те же, что в форме на экране. */
export const MESSAGE_MAX = 8000;
export const SESSION_TITLE_MAX = 200;

/**
 * Тело `POST /api/sessions` — новое занятие.
 *
 * Без `title` сервис ставит «Занятие <дата>»: пустое имя в списке выглядело бы
 * поломкой, а придумывать заголовок заранее не из чего.
 */
export class CreateSessionDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'title должен быть строкой' })
  @MaxLength(SESSION_TITLE_MAX, { message: `title длиннее ${SESSION_TITLE_MAX} символов` })
  title?: string;
}

/** Тело `PATCH /api/sessions/:id` — переименование (меняется только заголовок). */
export class UpdateSessionDto {
  @Transform(trim)
  @IsString({ message: 'title должен быть строкой' })
  @MinLength(1, { message: 'title не может быть пустым' })
  @MaxLength(SESSION_TITLE_MAX, { message: `title длиннее ${SESSION_TITLE_MAX} символов` })
  title: string;
}

/** Query `GET /api/sessions` — листание списка занятий. */
export class ListSessionsQueryDto {
  @IsOptional()
  @Transform(toNumber)
  @IsInt({ message: 'limit должен быть целым числом' })
  @Min(1, { message: 'limit не может быть меньше 1' })
  @Max(100, { message: 'limit не может быть больше 100' })
  limit?: number;

  @IsOptional()
  @Transform(toNumber)
  @IsInt({ message: 'offset должен быть целым числом' })
  @Min(0, { message: 'offset не может быть отрицательным' })
  offset?: number;
}

/**
 * Тело `POST /api/sessions/:id/messages` — реплика ученика.
 *
 * `retry` — повтор после ошибки: сообщение ученика уже сохранено, дублировать
 * его в истории не нужно. С флагом сервис переиспользует последнюю реплику с
 * тем же текстом (и убирает прерванный ответ), а сгенерированный ответ просит
 * заново.
 */
export class CreateMessageDto {
  @Transform(trim)
  @IsString({ message: 'content должен быть строкой' })
  @MinLength(1, { message: 'Сообщение не может быть пустым' })
  @MaxLength(MESSAGE_MAX, { message: `Сообщение длиннее ${MESSAGE_MAX} символов` })
  content: string;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'retry должен быть true или false' })
  retry?: boolean;
}
