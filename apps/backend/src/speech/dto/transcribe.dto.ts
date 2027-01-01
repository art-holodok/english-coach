import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';
import { SPEECH_LANGUAGES, type SpeechLanguage } from '../speech.config';

/** Пустая строка из multipart — это «язык не передан» (авто). */
const optionalTrim = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

/**
 * Текстовые поля multipart-запроса `POST /api/speech/transcriptions`.
 *
 * `language` необязателен: без него Groq определяет язык сам (русский и
 * английский). В списке — только `en`/`ru` на будущее.
 */
export class TranscribeSpeechDto {
  @IsOptional()
  @Transform(optionalTrim)
  @IsIn(SPEECH_LANGUAGES, { message: 'language должен быть en или ru' })
  language?: SpeechLanguage;
}
