/**
 * Стоп-слова голосового режима (задача 12.3, D24).
 *
 * Чистые функции без Nest/декораторов: их используют DTO настроек
 * (`SpeechSettingsDto`), сервис настроек (`settings.speech.stopWords`) и
 * unit-тест (`apps/backend/tests/stop-words-validation.test.mjs`).
 *
 * Правила — зеркало фронтенда (`apps/frontend/app/utils/speech.ts`):
 * список строк, не больше `STOP_WORDS_MAX` фраз, каждая после обрезки
 * пробелов — от 1 до `STOP_WORD_MAX_LENGTH` символов. Пустой список допустим:
 * это осознанное «стоп-слов нет, реплику завершаю только тапом».
 */

/** Дефолтный список стоп-фраз (русские и английские). */
export const STOP_WORDS_DEFAULT = [
  'stop',
  'done',
  "that's all",
  'finished',
  'стоп',
  'готово',
  'хватит',
  'всё',
] as const;

/** Максимум фраз в списке. */
export const STOP_WORDS_MAX = 20;

/** Максимальная длина одной фразы (после нормализации). */
export const STOP_WORD_MAX_LENGTH = 40;

/** Нормализация одной фразы: обрезка краёв и схлопывание пробелов. */
export function normalizeStopWord(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Текст ошибки для недопустимого списка; `null` — список корректен.
 *
 * Сообщения русские и годятся и для 400 в DTO, и для unit-теста.
 */
export function stopWordsError(value: unknown): string | null {
  if (!Array.isArray(value)) return 'stopWords должен быть массивом строк';
  if (value.length > STOP_WORDS_MAX) {
    return `stopWords: не больше ${STOP_WORDS_MAX} фраз`;
  }
  for (const item of value) {
    if (typeof item !== 'string') return 'stopWords: каждая фраза должна быть строкой';
    const phrase = normalizeStopWord(item);
    if (!phrase) return 'stopWords: пустая фраза — уберите лишнюю запятую';
    if (phrase.length > STOP_WORD_MAX_LENGTH) {
      return `stopWords: фраза не длиннее ${STOP_WORD_MAX_LENGTH} символов`;
    }
  }
  return null;
}

/** Список стоп-слов валиден (пустой массив — тоже валидный). */
export function isValidStopWords(value: unknown): value is string[] {
  return stopWordsError(value) === null;
}

/** Текст ошибки для class-validator (пустая строка, если значение корректно). */
export function stopWordsMessage(value: unknown): string {
  return stopWordsError(value) ?? '';
}

/**
 * Нормализованный список из настроек/БД; битое значение → `fallback`
 * (дефолтный список). Возвращает новый массив — дефолт не мутируется.
 */
export function normalizeStopWords(
  value: unknown,
  fallback: readonly string[] = STOP_WORDS_DEFAULT,
): string[] {
  if (!isValidStopWords(value)) return fallback.map((phrase) => normalizeStopWord(phrase));
  return value.map((phrase) => normalizeStopWord(phrase));
}
