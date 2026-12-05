import { Transform } from 'class-transformer';
import { IsObject, IsOptional, IsString, Length } from 'class-validator';
import { PROFILE_NAME_MAX } from '../theme-tune';

/** Название профиля: 1–40 символов после `trim` (как в `CreateThemeProfileDto`). */
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * Тело `PATCH /api/theme-profiles/:id` — частичное обновление.
 *
 * Присланные поля заменяются, отсутствующие остаются как были: `{ name }` —
 * переименование, `{ settings }` — сохранение правок вида. Внутри `settings`
 * недостающие поля берутся из текущих настроек профиля (слияние в
 * `normalizeThemeTune`), поэтому панель может прислать как весь объект, так и
 * одну изменённую часть.
 */
export class UpdateThemeProfileDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'name должен быть строкой' })
  @Length(1, PROFILE_NAME_MAX, {
    message: `name должен быть от 1 до ${PROFILE_NAME_MAX} символов`,
  })
  name?: string;

  @IsOptional()
  @IsObject({ message: 'settings должен быть объектом' })
  settings?: Record<string, unknown>;
}
