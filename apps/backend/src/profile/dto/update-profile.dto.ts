import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Допустимые уровни CEFR. `B1+` — промежуточная ступень, её владелец тоже выбирает. */
export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B1+', 'B2', 'C1', 'C2'] as const;
export type CefrLevel = (typeof CEFR_LEVELS)[number];

/** Пределы профиля (те же значения проверяет форма на экране). */
export const PROFILE_ERRORS_MAX = 50;
export const PROFILE_ERROR_KIND_MAX = 40;
export const PROFILE_ERROR_EXAMPLE_MAX = 200;
export const PROFILE_GOALS_MAX = 20;
export const PROFILE_GOAL_MAX = 200;
export const PROFILE_METHOD_MAX = 2000;

/**
 * Одна частая ошибка ученика.
 *
 * `kind` — короткая тема («артикли», «Present Perfect»), `example` — фраза,
 * в которой ошибка проявилась. `lastSeen` — ISO-дата: когда заметили в
 * последний раз; в v1 её ставит клиент/владелец, в D29 — журнал `error_events`.
 */
export class ProfileErrorDto {
  @Transform(trim)
  @IsString({ message: 'kind должен быть строкой' })
  @MinLength(1, { message: 'kind не может быть пустым' })
  @MaxLength(PROFILE_ERROR_KIND_MAX, {
    message: `kind длиннее ${PROFILE_ERROR_KIND_MAX} символов`,
  })
  kind: string;

  @Transform(trim)
  @IsString({ message: 'example должен быть строкой' })
  @MinLength(1, { message: 'example не может быть пустым' })
  @MaxLength(PROFILE_ERROR_EXAMPLE_MAX, {
    message: `example длиннее ${PROFILE_ERROR_EXAMPLE_MAX} символов`,
  })
  example: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'lastSeen должен быть строкой' })
  @MaxLength(40, { message: 'lastSeen слишком длинный' })
  lastSeen?: string;
}

/** Методика занятия. Пока одно поле — свободные заметки «как учить». */
export class ProfileMethodDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'notes должен быть строкой' })
  @MaxLength(PROFILE_METHOD_MAX, { message: `notes длиннее ${PROFILE_METHOD_MAX} символов` })
  notes?: string;
}

/**
 * Тело `PATCH /api/profile` — частичная правка профиля.
 *
 * Не присланное поле не меняется (`undefined`), присланное `null` у `level` —
 * «уровень неизвестен». `levelHistory` правкой не трогаем: история дописывается
 * сервисом при смене уровня, иначе она перестала бы быть историей.
 */
export class UpdateProfileDto {
  @IsOptional()
  @IsIn(CEFR_LEVELS, {
    message: `level должен быть одним из: ${CEFR_LEVELS.join(', ')} или null`,
  })
  level?: CefrLevel | null;

  @IsOptional()
  @IsArray({ message: 'goals должен быть массивом строк' })
  @ArrayMaxSize(PROFILE_GOALS_MAX, { message: `целей не может быть больше ${PROFILE_GOALS_MAX}` })
  @IsString({ each: true, message: 'goal должен быть строкой' })
  @MaxLength(PROFILE_GOAL_MAX, {
    each: true,
    message: `цель длиннее ${PROFILE_GOAL_MAX} символов`,
  })
  goals?: string[];

  @IsOptional()
  @IsArray({ message: 'errors должен быть массивом' })
  @ArrayMaxSize(PROFILE_ERRORS_MAX, {
    message: `ошибок не может быть больше ${PROFILE_ERRORS_MAX}`,
  })
  @ValidateNested({ each: true })
  @Type(() => ProfileErrorDto)
  errors?: ProfileErrorDto[];

  @IsOptional()
  @IsObject({ message: 'method должен быть объектом' })
  @ValidateNested()
  @Type(() => ProfileMethodDto)
  method?: ProfileMethodDto;
}
