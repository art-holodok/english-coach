import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  TEXTBOOK_ANSWER_MAX,
  TEXTBOOK_BANK_MAX,
  TEXTBOOK_BANK_WORD_MAX,
  TEXTBOOK_BLANKS_PER_ITEM_MAX,
  TEXTBOOK_INSTRUCTION_MAX,
  TEXTBOOK_ITEM_ID_MAX,
  TEXTBOOK_ITEMS_MAX,
  TEXTBOOK_SEGMENT_MAX,
  TEXTBOOK_SOURCE_MAX,
  TEXTBOOK_TEXT_MAX,
  TEXTBOOK_TITLE_MAX,
} from '../textbook.contract';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((entry) => (typeof entry === 'string' ? entry.trim() : entry))
    : value;

/**
 * Пункт упражнения в теле `POST /` и `PATCH /:id`.
 *
 * Базовая форма проверяется здесь (типы, размеры массивов, длина строк), а
 * смысловые правила — в `textbook.contract.ts` (`parseStrictItems`): там русские
 * сообщения про пустой эталон, число частей `segments` и `alternatives`.
 * `id` принимаем, но не сохраняем — сервис перенумеровывает пункты в `i1..iN`.
 */
export class TextbookItemDto {
  @IsOptional()
  @IsString({ message: 'id пункта должен быть строкой' })
  @MaxLength(TEXTBOOK_ITEM_ID_MAX, { message: `id пункта длиннее ${TEXTBOOK_ITEM_ID_MAX} символов` })
  id?: string;

  @IsArray({ message: 'segments должен быть массивом строк' })
  @IsString({ each: true, message: 'segments должен быть массивом строк' })
  @MaxLength(TEXTBOOK_SEGMENT_MAX, {
    each: true,
    message: `Часть текста (segments) длиннее ${TEXTBOOK_SEGMENT_MAX} символов`,
  })
  segments: string[];

  @IsArray({ message: 'answers должен быть массивом строк' })
  @ArrayMinSize(1, { message: 'В пункте нужен хотя бы один пропуск' })
  @ArrayMaxSize(TEXTBOOK_BLANKS_PER_ITEM_MAX, {
    message: `В пункте не может быть больше ${TEXTBOOK_BLANKS_PER_ITEM_MAX} пропусков`,
  })
  @IsString({ each: true, message: 'answers должен быть массивом строк' })
  @MaxLength(TEXTBOOK_ANSWER_MAX, {
    each: true,
    message: `Эталон длиннее ${TEXTBOOK_ANSWER_MAX} символов`,
  })
  answers: string[];

  /**
   * Допустимые варианты по пропускам (`alternatives[i]` — массив строк).
   * Внутреннюю форму проверяет `parseStrictItems`: `class-validator` не умеет
   * вложенные массивы массивов строк без отдельного класса.
   */
  @IsOptional()
  @IsArray({ message: 'alternatives должен быть массивом массивов строк' })
  alternatives?: string[][];
}

/** Тело `POST /api/textbook-exercises/parse` — текст упражнения из учебника. */
export class ParseTextbookDto {
  @Transform(trim)
  @IsString({ message: 'text должен быть строкой' })
  @MinLength(1, { message: 'Вставьте текст упражнения' })
  @MaxLength(TEXTBOOK_TEXT_MAX, {
    message: `Текст упражнения длиннее ${TEXTBOOK_TEXT_MAX} символов`,
  })
  text: string;
}

/** Тело `POST /api/textbook-exercises` — сохранить черновик упражнения. */
export class CreateTextbookExerciseDto {
  @Transform(trim)
  @IsString({ message: 'title должен быть строкой' })
  @MinLength(1, { message: 'Впишите название упражнения' })
  @MaxLength(TEXTBOOK_TITLE_MAX, {
    message: `Название длиннее ${TEXTBOOK_TITLE_MAX} символов`,
  })
  title: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'source должен быть строкой' })
  @MaxLength(TEXTBOOK_SOURCE_MAX, {
    message: `Источник длиннее ${TEXTBOOK_SOURCE_MAX} символов`,
  })
  source?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'instruction должен быть строкой' })
  @MaxLength(TEXTBOOK_INSTRUCTION_MAX, {
    message: `Задание длиннее ${TEXTBOOK_INSTRUCTION_MAX} символов`,
  })
  instruction?: string | null;

  @IsOptional()
  @IsArray({ message: 'bank должен быть массивом слов' })
  @ArrayMaxSize(TEXTBOOK_BANK_MAX, {
    message: `В банке не может быть больше ${TEXTBOOK_BANK_MAX} слов`,
  })
  @IsString({ each: true, message: 'Слова банка должны быть строками' })
  @MaxLength(TEXTBOOK_BANK_WORD_MAX, {
    each: true,
    message: `Слово банка длиннее ${TEXTBOOK_BANK_WORD_MAX} символов`,
  })
  @Transform(trimEach)
  bank?: string[] | null;

  @IsArray({ message: 'items должен быть массивом пунктов' })
  @ArrayMinSize(1, { message: 'В упражнении должен быть хотя бы один пункт' })
  @ArrayMaxSize(TEXTBOOK_ITEMS_MAX, {
    message: `В упражнении не может быть больше ${TEXTBOOK_ITEMS_MAX} пунктов`,
  })
  @ValidateNested({ each: true })
  @Type(() => TextbookItemDto)
  items: TextbookItemDto[];
}

/**
 * Тело `PATCH /api/textbook-exercises/:id` — частичная правка.
 *
 * Присланные `items`/`bank` заменяются целиком (той же валидацией, что при
 * создании); не присланные — остаются как были. `source`/`instruction` можно
 * сбросить в `null`.
 */
export class UpdateTextbookExerciseDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'title должен быть строкой' })
  @MinLength(1, { message: 'Название упражнения не может быть пустым' })
  @MaxLength(TEXTBOOK_TITLE_MAX, {
    message: `Название длиннее ${TEXTBOOK_TITLE_MAX} символов`,
  })
  title?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'source должен быть строкой' })
  @MaxLength(TEXTBOOK_SOURCE_MAX, {
    message: `Источник длиннее ${TEXTBOOK_SOURCE_MAX} символов`,
  })
  source?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'instruction должен быть строкой' })
  @MaxLength(TEXTBOOK_INSTRUCTION_MAX, {
    message: `Задание длиннее ${TEXTBOOK_INSTRUCTION_MAX} символов`,
  })
  instruction?: string | null;

  @IsOptional()
  @IsArray({ message: 'bank должен быть массивом слов' })
  @ArrayMaxSize(TEXTBOOK_BANK_MAX, {
    message: `В банке не может быть больше ${TEXTBOOK_BANK_MAX} слов`,
  })
  @IsString({ each: true, message: 'Слова банка должны быть строками' })
  @MaxLength(TEXTBOOK_BANK_WORD_MAX, {
    each: true,
    message: `Слово банка длиннее ${TEXTBOOK_BANK_WORD_MAX} символов`,
  })
  @Transform(trimEach)
  bank?: string[] | null;

  @IsOptional()
  @IsArray({ message: 'items должен быть массивом пунктов' })
  @ArrayMinSize(1, { message: 'В упражнении должен быть хотя бы один пункт' })
  @ArrayMaxSize(TEXTBOOK_ITEMS_MAX, {
    message: `В упражнении не может быть больше ${TEXTBOOK_ITEMS_MAX} пунктов`,
  })
  @ValidateNested({ each: true })
  @Type(() => TextbookItemDto)
  items?: TextbookItemDto[];
}

/**
 * Ответы одного пункта в попытке (`POST /:id/attempt`).
 *
 * `answers` — массив строк по пропускам. Пустая строка и неполный массив
 * допустимы: это неверные пропуски, а не `400` (проверка мягкая к недобору).
 */
export class TextbookAttemptAnswerDto {
  @Transform(trim)
  @IsString({ message: 'itemId должен быть строкой' })
  @MinLength(1, { message: 'itemId не может быть пустым' })
  @MaxLength(TEXTBOOK_ITEM_ID_MAX, {
    message: `itemId длиннее ${TEXTBOOK_ITEM_ID_MAX} символов`,
  })
  itemId: string;

  @Transform(trimEach)
  @IsArray({ message: 'answers должен быть массивом строк' })
  @IsString({ each: true, message: 'answers должен быть массивом строк' })
  @MaxLength(TEXTBOOK_ANSWER_MAX, {
    each: true,
    message: `Ответ длиннее ${TEXTBOOK_ANSWER_MAX} символов`,
  })
  answers: string[];
}

/** Тело `POST /api/textbook-exercises/:id/attempt`. */
export class AttemptTextbookDto {
  @Transform(trim)
  @IsString({ message: 'attemptId должен быть строкой' })
  @IsUUID('all', { message: 'attemptId должен быть UUID' })
  attemptId: string;

  @IsArray({ message: 'answers должен быть массивом' })
  @ValidateNested({ each: true })
  @Type(() => TextbookAttemptAnswerDto)
  answers: TextbookAttemptAnswerDto[];
}
