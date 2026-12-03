import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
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

/** `true`/`false` из JSON или формы (`1`/`0` тоже принимаем). */
const toBoolean = ({ value }: { value: unknown }) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (text === 'true' || text === '1' || text === 'on') return true;
    if (text === 'false' || text === '0' || text === 'off') return false;
  }
  return value;
};

/**
 * Настройки занятий (`chat`).
 *
 * `coaching` — тумблер «Разбор» / «Свободный разговор»: во втором режиме
 * промпт не получает «темы в фокусе» и правила коррекции (D29).
 */
export class ChatSettingsDto {
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'coaching должен быть true или false' })
  coaching?: boolean;
}

/**
 * Тело `PATCH /api/settings`.
 *
 * Принимаются только известные разделы и ключи (`ValidationPipe` с
 * `whitelist: true` выбрасывает незнакомые поля), поэтому случайный запрос не
 * заводит мусор в БД. Частичное обновление: можно прислать только `cards`.
 *
 * Раздела `drills` здесь нет намеренно: отметки «отработали тему сегодня» —
 * данные сервера, клиент их не правит.
 */
export class UpdateSettingsDto {
  @IsOptional()
  @IsObject({ message: 'cards должен быть объектом' })
  @ValidateNested()
  @Type(() => CardsSettingsDto)
  cards?: CardsSettingsDto;

  @IsOptional()
  @IsObject({ message: 'chat должен быть объектом' })
  @ValidateNested()
  @Type(() => ChatSettingsDto)
  chat?: ChatSettingsDto;
}
