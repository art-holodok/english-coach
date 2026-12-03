import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Пустая строка/`null` в необязательном числе — это «не пришло», а не `NaN`. */
const optionalNumber = ({ value }: { value: unknown }) =>
  value === undefined || value === null || value === '' ? undefined : Number(value);

/**
 * Тело `POST /api/lexemes` — слово в словарь.
 *
 * Одна ручка, два способа добавить:
 *
 *  1. **Из книги** (читалка): `sourceBookId` + `sourceChapterIndex` +
 *     `sourceOffset` + `context` — предложение, в котором встретилось слово.
 *     Ключ идемпотентности — вся эта четвёрка вместе с `text`.
 *  2. **Вручную** (раздел «Словарь»): только `text`, `translation` и
 *     необязательный `context`. Источник не передаётся — сервис сам понимает,
 *     что слово ручное (`sourceBookId = NULL`), и дедуплицирует по `LOWER(text)`
 *     среди ручных слов.
 *
 * Общие пределы здесь — самые широкие из двух режимов (книжный `text` — до 255
 * символов). Узкие пределы ручного ввода (слово ≤ 120, обязательный перевод
 * ≤ 400, контекст ≤ 400) проверяет сервис: они зависят от режима, а
 * `class-validator` не умеет условные ограничения на одном поле.
 */
export class CreateLexemeDto {
  @Transform(trim)
  @IsString({ message: 'text должен быть строкой' })
  @MinLength(1, { message: 'text не может быть пустым' })
  @MaxLength(255, { message: 'text длиннее 255 символов — это уже не слово' })
  text: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'translation должен быть строкой' })
  @MaxLength(4000, { message: 'translation слишком длинный' })
  translation?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'context должен быть строкой' })
  @MaxLength(1000, { message: 'context длиннее 1000 символов' })
  context?: string;

  @IsOptional()
  @Transform(optionalNumber)
  @IsInt({ message: 'sourceBookId должен быть целым числом' })
  @Min(1, { message: 'sourceBookId должен быть положительным' })
  sourceBookId?: number;

  @IsOptional()
  @Transform(optionalNumber)
  @IsInt({ message: 'sourceChapterIndex должен быть целым числом' })
  @Min(0, { message: 'sourceChapterIndex не может быть отрицательным' })
  sourceChapterIndex?: number;

  @IsOptional()
  @Transform(optionalNumber)
  @IsInt({ message: 'sourceOffset должен быть целым числом' })
  @Min(0, { message: 'sourceOffset не может быть отрицательным' })
  sourceOffset?: number;
}

/** Пределы ручного ввода (задача `cards_intake_and_list`). */
export const MANUAL_TEXT_MAX = 120;
export const MANUAL_TRANSLATION_MAX = 400;
export const MANUAL_CONTEXT_MAX = 400;
