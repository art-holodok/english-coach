/**
 * Общие константы и проверки озвучки (TTS, задача 12.2, D24).
 *
 * Чистые функции без Nest/декораторов: их используют DTO
 * (`SynthesizeSpeechDto`), настройки (`settings.speech.ttsSpeed`), сервис и
 * unit-тест (`apps/backend/tests/tts-validation.test.mjs`).
 */

/** Границы скорости речи: 0.7..1.3 с шагом 0.05 (дефолт 1.0). */
export const TTS_SPEED_MIN = 0.7;
export const TTS_SPEED_MAX = 1.3;
export const TTS_SPEED_STEP = 0.05;
export const TTS_SPEED_DEFAULT = 1;

/** Предел длины текста реплики для синтеза. */
export const TTS_TEXT_MAX = 2000;

/** Русские тексты ошибок — их же показывает интерфейс (`utils/speech.ts`). */
export const TTS_ERROR_TEXTS = {
  disabled: 'Озвучка недоступна',
  empty: 'Пустой текст — нечего озвучивать',
  tooLong: `Текст длиннее ${TTS_TEXT_MAX} символов — сократите`,
  speedRange: `Скорость должна быть числом от ${TTS_SPEED_MIN} до ${TTS_SPEED_MAX}`,
  speedStep: `Скорость должна быть кратна ${TTS_SPEED_STEP}`,
  speed: 'Скорость должна быть от 0.7 до 1.3 с шагом 0.05',
  failed: 'Не удалось озвучить текст — попробуйте ещё раз',
  timeout: 'Озвучка не успела за 15 секунд — попробуйте ещё раз',
} as const;

/**
 * Скорость речи допустима: конечное число 0.7..1.3, кратное 0.05.
 *
 * Сравниваем в сотых, а не `value % 0.05`: у чисел с плавающей точкой
 * `1.05 % 0.05` даёт не ноль, и допустимое значение отбрасывалось бы.
 */
export function isValidTtsSpeed(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  const cents = Math.round(value * 100);
  if (Math.abs(value * 100 - cents) > 1e-6) return false;
  const min = Math.round(TTS_SPEED_MIN * 100);
  const max = Math.round(TTS_SPEED_MAX * 100);
  const step = Math.round(TTS_SPEED_STEP * 100);
  if (cents < min || cents > max) return false;
  return (cents - min) % step === 0;
}

/** Ближайшее допустимое значение скорости (для настроек из БД). */
export function normalizeTtsSpeed(value: unknown, fallback = TTS_SPEED_DEFAULT): number {
  if (!isValidTtsSpeed(value)) return fallback;
  return Math.round(value * 100) / 100;
}

/** Текст сообщения для неверной скорости (диапазон или шаг). */
export function ttsSpeedMessage(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return TTS_ERROR_TEXTS.speedRange;
  if (value < TTS_SPEED_MIN || value > TTS_SPEED_MAX) return TTS_ERROR_TEXTS.speedRange;
  return TTS_ERROR_TEXTS.speedStep;
}
