import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  type ValidationArguments,
} from 'class-validator';
import {
  TTS_ERROR_TEXTS,
  TTS_TEXT_MAX,
  isValidTtsSpeed,
  ttsSpeedMessage,
} from '../tts.validation';

/**
 * Скорость речи: только число 0.7..1.3 с шагом 0.05 (как на ползунке).
 * Проверка вынесена сюда, чтобы 400 приходил до запуска Piper.
 */
@ValidatorConstraint({ name: 'ttsSpeed', async: false })
export class TtsSpeedConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return isValidTtsSpeed(value);
  }

  defaultMessage(args: ValidationArguments): string {
    return ttsSpeedMessage(args.value);
  }
}

/**
 * Тело `POST /api/speech/tts`:
 *   text  — 1..2000 символов (пробелы по краям снимаются);
 *   speed — необязательно, 0.7..1.3 с шагом 0.05, по умолчанию 1.0.
 *
 * Тексты ошибок русские: их показывает интерфейс.
 */
export class SynthesizeSpeechDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Текст должен быть строкой' })
  @IsNotEmpty({ message: TTS_ERROR_TEXTS.empty })
  @MaxLength(TTS_TEXT_MAX, { message: TTS_ERROR_TEXTS.tooLong })
  text: string;

  @IsOptional()
  @Validate(TtsSpeedConstraint)
  speed?: number;
}
