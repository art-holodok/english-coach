import { Transform } from 'class-transformer';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';

/** Режимы перевода в читалке: одно предложение или абзац целиком. */
export const TRANSLATION_KINDS = ['sentence', 'paragraph'] as const;
export type TranslationKind = (typeof TRANSLATION_KINDS)[number];

/**
 * Предел текста одного запроса (символы).
 *
 * 4000 — это примерно абзац книги: больше в читалке не отправляется (клиент
 * обрезает абзац по границе предложения и предупреждает). Ограничение нужно и
 * для дневного лимита токенов: один запрос не должен съедать его целиком.
 */
export const TRANSLATION_TEXT_MAX = 4000;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * Тело `POST /api/translate` — фрагмент книги на перевод.
 *
 * Проверяется здесь, а не в сервисе, чтобы ошибки были одинаковыми и
 * человеческими: `kind` вне списка, пустой текст и текст длиннее предела
 * получают `400` с русским сообщением, а не `500` из глубины шлюза.
 *
 * `text` обрезается по краям **до** проверки длины: абзац, скопированный с
 * хвостовыми пробелами, не должен упираться в предел.
 */
export class TranslateDto {
  @IsIn(TRANSLATION_KINDS, { message: 'kind должен быть sentence или paragraph' })
  kind: TranslationKind;

  @Transform(trim)
  @IsString({ message: 'text должен быть строкой' })
  @MinLength(1, { message: 'Нечего переводить: текст пуст' })
  @MaxLength(TRANSLATION_TEXT_MAX, {
    message: `Текст для перевода длиннее ${TRANSLATION_TEXT_MAX} символов`,
  })
  text: string;
}
