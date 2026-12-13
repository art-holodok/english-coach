import { DISTILL_TEXT_MAX } from '../errors/distill.prompt';

/**
 * Пределы сочинения — одно место, потому что их проверяют три слоя: DTO
 * (`class-validator`), промпт (что просим у модели) и сервис (обрезка/порог).
 *
 * `ESSAY_TEXT_MAX` совпадает с `DISTILL_TEXT_MAX`: текст хранится целиком, но
 * разбор всё равно берёт не больше 8000 символов, и «написано больше, чем
 * разберётся» — сюрприз, которого быть не должно.
 */
export const ESSAY_TEXT_MAX = DISTILL_TEXT_MAX;

/** Тема — колонка `varchar(200)`: тема не должна превращаться в абзац. */
export const ESSAY_TOPIC_MAX = 200;

/** Подсказка репетитора — одна-две фразы по-русски. */
export const ESSAY_HINT_MAX = 400;

/** Меньше 30 слов разбирать бессмысленно: ошибок не видно, статистику портит. */
export const ESSAY_MIN_WORDS = 30;

/** Объём задания: ниже 80 слов текст не проверяет структуру, выше 150 — уже не упражнение. */
export const ESSAY_TARGET_WORDS_MIN = 80;
export const ESSAY_TARGET_WORDS_MAX = 150;
export const ESSAY_TARGET_WORDS_DEFAULT = 120;

/** Тема легаси-сочинения (`POST /api/progress/essay` не присылал темы). */
export const LEGACY_ESSAY_TOPIC = 'Сочинение без темы';

/** Сколько тем показываем модели как «уже было» — чтобы не повторялась. */
export const ESSAY_RECENT_TOPICS = 5;
