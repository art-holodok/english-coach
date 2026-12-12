import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * Допустимые уровни CEFR (`A1`..`C2`). Уровень — **только для чтения** (D29):
 * его вычисляет `LevelService` по свидетельствам, а не выбирает владелец.
 * Константа остаётся справочной (лестница для расчёта и проверок).
 */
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
 *
 * Обязательна **только тема**: пример необязателен (владелец часто помнит тему,
 * но не фразу) — пустая строка допустима и сохраняется как есть. Пустая тема
 * по-прежнему 400: без неё запись бессмысленна.
 */
export class ProfileErrorDto {
  @Transform(trim)
  @IsString({ message: 'kind должен быть строкой' })
  @MinLength(1, { message: 'kind не может быть пустым' })
  @MaxLength(PROFILE_ERROR_KIND_MAX, {
    message: `kind длиннее ${PROFILE_ERROR_KIND_MAX} символов`,
  })
  kind: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'example должен быть строкой' })
  @MaxLength(PROFILE_ERROR_EXAMPLE_MAX, {
    message: `example длиннее ${PROFILE_ERROR_EXAMPLE_MAX} символов`,
  })
  example?: string;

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
 * Присланное поле меняется, не присланное — нет. **`level` здесь больше нет**
 * (D29): уровень вычисляется по свидетельствам с гистерезисом, а не вводится
 * владельцем. Глобальный `ValidationPipe` работает с `whitelist: true`, поэтому
 * старое поле `level` в теле просто отбрасывается (запрос остаётся успешным) и
 * уровень не меняет — поле в ответе существует только для чтения.
 *
 * Ручными остаются `goals`, `errors` и `method`: это данные владельца, а не
 * производные величины.
 */
export class UpdateProfileDto {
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
