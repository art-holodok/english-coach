import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsObject,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * Настройки повторения (`cards`).
 *
 * `newPerDay` — сколько новых карточек можно взять за календарный день.
 * 1..200: ноль в FSRS бессмыслен (новые не появятся никогда и это выглядит как
 * поломка), а больше 200 за день владелец всё равно не пройдёт.
 */
export class CardsSettingsDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'newPerDay должен быть целым числом' })
  @Min(1, { message: 'newPerDay не может быть меньше 1' })
  @Max(200, { message: 'newPerDay не может быть больше 200' })
  newPerDay?: number;
}

/**
 * Тело `PATCH /api/settings`.
 *
 * Принимаются только известные разделы и ключи (`ValidationPipe` с
 * `whitelist: true` выбрасывает незнакомые поля), поэтому случайный запрос не
 * заводит мусор в БД. Частичное обновление: можно прислать только `cards`.
 */
export class UpdateSettingsDto {
  @IsOptional()
  @IsObject({ message: 'cards должен быть объектом' })
  @ValidateNested()
  @Type(() => CardsSettingsDto)
  cards?: CardsSettingsDto;
}
