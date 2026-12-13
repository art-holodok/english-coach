import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ESSAY_HINT_MAX,
  ESSAY_TARGET_WORDS_MAX,
  ESSAY_TARGET_WORDS_MIN,
  ESSAY_TEXT_MAX,
  ESSAY_TOPIC_MAX,
} from '../essay.limits';
import { ESSAY_TOPIC_SOURCES, type EssayTopicSource } from '../entities/essay.entity';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

const toNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  return Number(value);
};

const toBoolean = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  return text === 'true' || text === '1' || text === 'yes';
};

/**
 * Тело `POST /api/essays` — новый черновик.
 *
 * Тема обязательна (она — заголовок сочинения в списке), текст можно не
 * присылать: экран создаёт черновик и пишет в него по мере набора. Если тема
 * пришла от репетитора (`POST /api/essays/topic`), клиент передаёт
 * `topicSource: 'llm'` и, по желанию, `hint`/`targetWords` — они нужны только
 * для памяти экрана, модель их не разбирает.
 */
export class CreateEssayDto {
  @Transform(trim)
  @IsString({ message: 'topic должен быть строкой' })
  @MinLength(1, { message: 'Впишите тему сочинения' })
  @MaxLength(ESSAY_TOPIC_MAX, { message: `Тема длиннее ${ESSAY_TOPIC_MAX} символов` })
  topic: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'text должен быть строкой' })
  @MaxLength(ESSAY_TEXT_MAX, { message: `Текст длиннее ${ESSAY_TEXT_MAX} символов` })
  text?: string;

  @IsOptional()
  @IsIn(ESSAY_TOPIC_SOURCES, { message: 'topicSource должен быть llm | manual' })
  topicSource?: EssayTopicSource;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'hint должен быть строкой' })
  @MaxLength(ESSAY_HINT_MAX, { message: `Подсказка длиннее ${ESSAY_HINT_MAX} символов` })
  hint?: string;

  @IsOptional()
  @Transform(toNumber)
  @IsInt({ message: 'targetWords должен быть целым числом' })
  @Min(ESSAY_TARGET_WORDS_MIN, { message: `targetWords не может быть меньше ${ESSAY_TARGET_WORDS_MIN}` })
  @Max(ESSAY_TARGET_WORDS_MAX, { message: `targetWords не может быть больше ${ESSAY_TARGET_WORDS_MAX}` })
  targetWords?: number;
}

/**
 * Тело `PATCH /api/essays/:id` — правка **черновика**.
 *
 * Меняются только тема и текст (источник темы — если клиент явно его прислал).
 * Текст отправленного сочинения заморожен: правка после отправки разошлась бы с
 * разбором, поэтому сервис отвечает `409`, а не молча сохраняет.
 */
export class UpdateEssayDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'topic должен быть строкой' })
  @MinLength(1, { message: 'Тема не может быть пустой' })
  @MaxLength(ESSAY_TOPIC_MAX, { message: `Тема длиннее ${ESSAY_TOPIC_MAX} символов` })
  topic?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'text должен быть строкой' })
  @MaxLength(ESSAY_TEXT_MAX, { message: `Текст длиннее ${ESSAY_TEXT_MAX} символов` })
  text?: string;

  @IsOptional()
  @IsIn(ESSAY_TOPIC_SOURCES, { message: 'topicSource должен быть llm | manual' })
  topicSource?: EssayTopicSource;
}

/**
 * Тело `POST /api/essays/:id/submit` — отправить на разбор.
 *
 * `force: true` — кнопка «Разобрать снова»: новая задача разбора поверх уже
 * разобранного (ошибки не удаляются, дубли отсекает уникальный ключ журнала).
 * Без флага повторная отправка разобранного — `409`.
 */
export class SubmitEssayDto {
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'force должен быть true или false' })
  force?: boolean;
}

/** Пределы листания списка сочинений. */
export const ESSAYS_DEFAULT_LIMIT = 30;
export const ESSAYS_MAX_LIMIT = 100;

/**
 * Query `GET /api/essays` — листание списка.
 *
 * Фильтров по статусу пока нет: сочинений у одного владельца десятки, а не
 * тысячи, и «все мои сочинения по дате» — то, что нужно на экране.
 */
export class ListEssaysQueryDto {
  @IsOptional()
  @Transform(toNumber)
  @IsInt({ message: 'limit должен быть целым числом' })
  @Min(1, { message: 'limit не может быть меньше 1' })
  @Max(ESSAYS_MAX_LIMIT, { message: `limit не может быть больше ${ESSAYS_MAX_LIMIT}` })
  limit?: number;

  @IsOptional()
  @Transform(toNumber)
  @IsInt({ message: 'offset должен быть целым числом' })
  @Min(0, { message: 'offset не может быть отрицательным' })
  offset?: number;
}

