import { Transform } from 'class-transformer';
import { IsObject, IsOptional, IsString, Length } from 'class-validator';
import { PROFILE_NAME_MAX } from '../theme-tune';

/**
 * Название профиля: 1–40 символов **после** `trim`.
 *
 * Пробелы по краям отрезаются до проверки: «  Моя тема  » — это 8 символов, а
 * не 12, и профиль с именем из одних пробелов не создаётся (`400`).
 */
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * Тело `POST /api/theme-profiles`.
 *
 * `settings` намеренно `Record<string, unknown>`, а не вложенный DTO: настройки
 * вида проверяются белым списком в сервисе (`normalizeThemeTune`), где любое
 * неизвестное/битое значение заменяется дефолтом. Отклонять такой запрос через
 * `400` нельзя — владелец открыл бы профиль и увидел пустой вид вместо «чистых
 * тем». `@IsObject` отсекает только совсем не объект (массив, строку, число).
 */
export class CreateThemeProfileDto {
  @Transform(trim)
  @IsString({ message: 'name должен быть строкой' })
  @Length(1, PROFILE_NAME_MAX, {
    message: `name должен быть от 1 до ${PROFILE_NAME_MAX} символов`,
  })
  name: string;

  @IsOptional()
  @IsObject({ message: 'settings должен быть объектом' })
  settings?: Record<string, unknown>;
}
