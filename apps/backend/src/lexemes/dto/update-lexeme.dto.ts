import { Transform } from 'class-transformer';
import { IsEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * Тело `PATCH /api/lexemes/:id` — правка слова.
 *
 * Менять можно только `translation` и `context`: `text` — идентичность записи
 * (по нему ищутся дубликаты и строится пара карточек), поэтому смена слова это
 * «удалить и добавить», а не `PATCH`. Присланный `text` — ошибка 400 (`IsEmpty`
 * принимает только «не прислали»), чтобы клиент не думал, что переименование
 * сохранилось.
 *
 * Карточки не пересоздаются: их лицо и оборот считаются из лексемы при каждой
 * выдаче (`CardsService.buildQueueCards`), поэтому новый перевод виден сразу, а
 * FSRS-состояние и история `reviews` остаются на месте.
 */
export class UpdateLexemeDto {
  @IsEmpty({
    message: 'text неизменяем: удалите слово и добавьте заново',
  })
  text?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'translation должен быть строкой' })
  @MinLength(1, { message: 'translation не может быть пустым — без него нечего спрашивать' })
  @MaxLength(400, { message: 'translation длиннее 400 символов' })
  translation?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'context должен быть строкой' })
  @MaxLength(400, { message: 'context длиннее 400 символов' })
  context?: string;
}
