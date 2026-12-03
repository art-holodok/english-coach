import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { DRILL_TASKS_MAX } from '../drill-recipe';

/** Предельная длина ответа ученика: длиннее эталона (200) с запасом на «а как лучше». */
export const DRILL_ANSWER_MAX = 300;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

const toNumberOrNull = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return null;
  return Number(value);
};

/** `startedAt` — ISO-строка; `Date` из тела тоже принимаем. */
const toIsoString = ({ value }: { value: unknown }) => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  return value;
};

/**
 * Один ответ ученика: задание (id реального события **или** индекс шаблона) и
 * то, что он ввёл. Ровно одно из двух полей задаёт источник задания — так
 * попытка ссылается на то, что показал `GET /api/drills`.
 */
export class DrillAnswerDto {
  @IsOptional()
  @Transform(toNumberOrNull)
  @IsInt({ message: 'eventId должен быть целым числом' })
  @Min(1, { message: 'eventId должен быть положительным' })
  eventId?: number | null;

  @IsOptional()
  @Transform(toNumberOrNull)
  @IsInt({ message: 'templateIndex должен быть целым числом' })
  @Min(0, { message: 'templateIndex не может быть отрицательным' })
  templateIndex?: number | null;

  @Transform(trim)
  @IsString({ message: 'answer должен быть строкой' })
  @MaxLength(DRILL_ANSWER_MAX, { message: `answer длиннее ${DRILL_ANSWER_MAX} символов` })
  answer: string;
}

/**
 * Тело `POST /api/drills/attempt`.
 *
 * `startedAt` — момент начала отработки: вместе с темой он делает попытку
 * идемпотентной (повторная отправка не задваивает события, а возвращает тот же
 * результат).
 */
export class AttemptDrillDto {
  @Transform(trim)
  @IsString({ message: 'topic должен быть строкой' })
  @MinLength(1, { message: 'topic не может быть пустым' })
  @MaxLength(40, { message: 'topic длиннее 40 символов' })
  topic: string;

  @Transform(toIsoString)
  @IsISO8601({}, { message: 'startedAt должен быть датой ISO' })
  startedAt: string;

  @IsArray({ message: 'answers должен быть массивом' })
  @ArrayMinSize(1, { message: 'в попытке должно быть хотя бы одно задание' })
  @ArrayMaxSize(DRILL_TASKS_MAX, {
    message: `в попытке не может быть больше ${DRILL_TASKS_MAX} заданий`,
  })
  @ValidateNested({ each: true })
  @Type(() => DrillAnswerDto)
  answers: DrillAnswerDto[];
}

/** Query `GET /api/drills` — тема отработки. */
export class DrillTasksQueryDto {
  @Transform(trim)
  @IsString({ message: 'topic должен быть строкой' })
  @MinLength(1, { message: 'Укажите тему отработки' })
  @MaxLength(40, { message: 'topic длиннее 40 символов' })
  topic: string;
}
