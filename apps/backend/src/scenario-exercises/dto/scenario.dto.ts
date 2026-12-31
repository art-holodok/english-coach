import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  SCENARIO_ANSWER_MAX,
  SCENARIO_BLANKS_PER_ITEM_MAX,
  SCENARIO_DESCRIPTION_INPUT_MAX,
  SCENARIO_ITEMS_MAX,
  SCENARIO_MATERIAL_MAX,
  SCENARIO_TITLE_MAX,
} from '../scenario.contract';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((entry) => (typeof entry === 'string' ? entry.trim() : entry))
    : value;

/** Тело `POST /api/scenario-exercises/propose` — описание словами и материал. */
export class ProposeScenarioDto {
  @Transform(trim)
  @IsString({ message: 'Описание сценария должно быть строкой' })
  @MinLength(1, { message: 'Опишите сценарий словами' })
  @MaxLength(SCENARIO_DESCRIPTION_INPUT_MAX, {
    message: `Описание сценария длиннее ${SCENARIO_DESCRIPTION_INPUT_MAX} символов`,
  })
  description: string;

  @Transform(trim)
  @IsString({ message: 'Материал должен быть строкой' })
  @MinLength(1, { message: 'Добавьте материал — предложения или текст для упражнения' })
  @MaxLength(SCENARIO_MATERIAL_MAX, {
    message: `Материал длиннее ${SCENARIO_MATERIAL_MAX} символов`,
  })
  material: string;
}

/**
 * Тело `POST /api/scenario-exercises` — сохранить черновик сценария.
 *
 * Базовая проверка типов/размеров здесь, смысловые правила (этапы, пропуски,
 * чанки, позиции) — в `parseStrictScenarioDraft` (`scenario.contract.ts`):
 * там русские сообщения про модель сценария и точные лимиты.
 */
export class CreateScenarioExerciseDto {
  @Transform(trim)
  @IsString({ message: 'Название сценария должно быть строкой' })
  @MinLength(1, { message: 'Впишите название сценария' })
  @MaxLength(SCENARIO_TITLE_MAX, {
    message: `Название длиннее ${SCENARIO_TITLE_MAX} символов`,
  })
  title: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Описание должно быть строкой' })
  @MaxLength(SCENARIO_DESCRIPTION_INPUT_MAX, {
    message: `Описание длиннее ${SCENARIO_DESCRIPTION_INPUT_MAX} символов`,
  })
  description?: string;

  @IsArray({ message: 'stages должен быть массивом этапов' })
  stages: unknown[];

  @IsArray({ message: 'items должен быть массивом пунктов' })
  @ArrayMaxSize(SCENARIO_ITEMS_MAX, {
    message: `В сценарии не может быть больше ${SCENARIO_ITEMS_MAX} пунктов`,
  })
  items: unknown[];
}

/** Ответы одного пункта `bank_fill` в попытке. */
export class ScenarioBankAnswerDto {
  @Transform(trim)
  @IsString({ message: 'itemId должен быть строкой' })
  @MinLength(1, { message: 'itemId не может быть пустым' })
  @MaxLength(32, { message: 'itemId длиннее 32 символов' })
  itemId: string;

  @Transform(trimEach)
  @IsArray({ message: 'answers должен быть массивом строк' })
  @ArrayMaxSize(SCENARIO_BLANKS_PER_ITEM_MAX, {
    message: `В пункте не может быть больше ${SCENARIO_BLANKS_PER_ITEM_MAX} ответов`,
  })
  @IsString({ each: true, message: 'answers должен быть массивом строк' })
  @MaxLength(SCENARIO_ANSWER_MAX, {
    each: true,
    message: `Ответ длиннее ${SCENARIO_ANSWER_MAX} символов`,
  })
  answers: string[];
}

/** Ответ ученика по одному выбранному чанку. */
export class ScenarioChunkAnswerDto {
  @Transform(trim)
  @IsString({ message: 'chunkId должен быть строкой' })
  @MinLength(1, { message: 'chunkId не может быть пустым' })
  @MaxLength(32, { message: 'chunkId длиннее 32 символов' })
  chunkId: string;

  @Transform(trim)
  @IsString({ message: 'answer должен быть строкой' })
  @MaxLength(SCENARIO_ANSWER_MAX, {
    message: `Ответ длиннее ${SCENARIO_ANSWER_MAX} символов`,
  })
  answer: string;
}

/** Тело `POST /api/scenario-exercises/:id/attempt`. */
export class AttemptScenarioDto {
  @Transform(trim)
  @IsString({ message: 'attemptId должен быть строкой' })
  @IsUUID('all', { message: 'attemptId должен быть UUID' })
  attemptId: string;

  @IsOptional()
  @IsArray({ message: 'bankAnswers должен быть массивом' })
  @ValidateNested({ each: true })
  @Type(() => ScenarioBankAnswerDto)
  bankAnswers?: ScenarioBankAnswerDto[];

  @IsOptional()
  @IsArray({ message: 'pickedChunks должен быть массивом id чанков' })
  @IsString({ each: true, message: 'pickedChunks должен быть массивом строк' })
  @MaxLength(32, { each: true, message: 'id чанка длиннее 32 символов' })
  @Transform(trimEach)
  pickedChunks?: string[];

  @IsOptional()
  @IsArray({ message: 'chunkAnswers должен быть массивом' })
  @ValidateNested({ each: true })
  @Type(() => ScenarioChunkAnswerDto)
  chunkAnswers?: ScenarioChunkAnswerDto[];
}
