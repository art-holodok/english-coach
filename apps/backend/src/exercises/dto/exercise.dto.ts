import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { EXERCISES_DAILY_MAX } from '../exercises.recipes';

/** Предельная длина ответа ученика: длиннее самого длинного предложения (200) с запасом. */
export const EXERCISE_ANSWER_MAX = 300;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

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
 * Один ответ ученика: задание из дневного набора (`itemId`) и то, что он ввёл
 * или выбрал. Пустой `answer` допустим — «пропустил»: это неверный ответ, а не
 * 400.
 */
export class ExerciseAnswerDto {
  @Transform(trim)
  @IsString({ message: 'itemId должен быть строкой' })
  @MinLength(1, { message: 'itemId не может быть пустым' })
  @MaxLength(64, { message: 'itemId длиннее 64 символов' })
  itemId: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'answer должен быть строкой' })
  @MaxLength(EXERCISE_ANSWER_MAX, { message: `answer длиннее ${EXERCISE_ANSWER_MAX} символов` })
  answer?: string;
}

/**
 * Тело `POST /api/exercises/attempt`.
 *
 * `attemptId` (uuid, его выдаёт клиент) делает попытку идемпотентной: повторная
 * отправка того же `attemptId` возвращает записанный результат и не плодит
 * строки в `exercise_attempts`. `startedAt` необязателен — по нему видно, за
 * какой день пересобирать набор (если упражнение начали до полуночи).
 */
export class AttemptExerciseDto {
  @Transform(trim)
  @IsString({ message: 'attemptId должен быть строкой' })
  @IsUUID('all', { message: 'attemptId должен быть UUID' })
  attemptId: string;

  @IsOptional()
  @Transform(toIsoString)
  @IsISO8601({}, { message: 'startedAt должен быть датой ISO' })
  startedAt?: string;

  @IsArray({ message: 'answers должен быть массивом' })
  @ArrayMinSize(1, { message: 'в попытке должно быть хотя бы одно задание' })
  @ArrayMaxSize(EXERCISES_DAILY_MAX, {
    message: `в попытке не может быть больше ${EXERCISES_DAILY_MAX} заданий`,
  })
  @ValidateNested({ each: true })
  @Type(() => ExerciseAnswerDto)
  answers: ExerciseAnswerDto[];
}
