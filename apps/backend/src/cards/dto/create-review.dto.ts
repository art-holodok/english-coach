import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

/** Оценка FSRS, которую присылает экран повторения. */
export const REVIEW_RATINGS = ['again', 'hard', 'good', 'easy'] as const;
export type ReviewRating = (typeof REVIEW_RATINGS)[number];

/**
 * Сценарий ответа: сам себя оценил (`self`), выбрал вариант (`choice`) или
 * написал определение своими словами (`production`, D26).
 *
 * У `production` две ручки: `POST /api/reviews/production` только **предлагает**
 * оценку по смыслу (`cards/production.prompt.ts`), а эта ручка пишет итоговую
 * оценку владельца (он вправе подтвердить предложение модели или переоценить
 * себя). `answer` дополнительно уходит в журнал ошибок: найденное моделью
 * пишется сразу, остальное — фоновой дистилляцией (D29).
 */
export const REVIEW_MODES = ['self', 'choice', 'production'] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];

/** Предел письменного ответа в продукции (символы). */
export const REVIEW_ANSWER_MAX = 2000;

/**
 * Ключ идемпотентности офлайн-события (uuid, который генерирует клиент).
 *
 * Длина с запасом: 36 символов у канонического uuid, но колонка шире — формат
 * ключа может смениться без миграции (валидация всё равно требует uuid).
 */
export const CLIENT_EVENT_ID_MAX = 64;

/** Обрезка пробелов вокруг значения (общая для строковых полей DTO карточек). */
export const trimValue = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Тело `POST /api/reviews` — оценка карточки.
 *
 * Оценку считает клиент по кнопке (в режиме `choice` — из правильности выбора),
 * сервер применяет её в FSRS. Неизвестная оценка — 400, а не «тихо good»:
 * иначе опечатка в клиенте испортит расписание карточки.
 */
export class CreateReviewDto {
  @Transform(({ value }) => Number(value))
  @IsInt({ message: 'cardId должен быть целым числом' })
  @Min(1, { message: 'cardId должен быть положительным' })
  cardId: number;

  @IsIn(REVIEW_RATINGS, { message: 'rating должен быть again | hard | good | easy' })
  rating: ReviewRating;

  @IsOptional()
  @IsIn(REVIEW_MODES, { message: 'mode должен быть self | choice | production' })
  mode?: ReviewMode;

  /**
   * Письменный ответ в продуктивном режиме (`mode = 'production'`): «дай
   * определение слова своими словами». Уходит в фоновый разбор ошибок и в
   * журнал `error_events` (D26 → D29) — поэтому ограничен по длине.
   */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'answer должен быть строкой' })
  @MaxLength(REVIEW_ANSWER_MAX, { message: `answer длиннее ${REVIEW_ANSWER_MAX} символов` })
  answer?: string;

  /**
   * Оценка, которую **предложила модель** (`POST /api/reviews/production`).
   *
   * Присылается, когда владелец переоценил себя: `rating` — его итоговая
   * оценка (её и применяет FSRS), `llmRating` — предложение модели. Так видно
   * расхождение «модель сказала hard, владелец — good» (D26). Оценки не
   * редактируются (D23): это два разных факта в одной строке `reviews`.
   *
   * Если владелец подтвердил предложение, поле можно не присылать: сервер сам
   * запишет то, что предложил градер (или ничего, если модель была недоступна).
   */
  @IsOptional()
  @IsIn(REVIEW_RATINGS, { message: 'llmRating должен быть again | hard | good | easy' })
  llmRating?: ReviewRating;

  /**
   * Ключ идемпотентности офлайн-события (D23) — uuid, который клиент присвоил
   * оценке в outbox до отправки.
   *
   * Присылается повторной отправкой одиночной офлайн-оценки: с ним обычный
   * `POST /api/reviews` становится идемпотентным — вторая отправка того же
   * события вернёт **200** с прежней записью (`duplicate: true`) и не сдвинет
   * FSRS. Без него работает привычное окно двойного клика (`5` секунд на
   * карточку): оценки из онлайна ключа не имеют.
   *
   * Требование uuid — не формальность: ключ генерирует клиент, и только
   * уникальный формат не даёт двум разным устройствам/вкладкам случайно
   * совпасть на `"1"`.
   */
  @IsOptional()
  @Transform(trimValue)
  @IsUUID('all', { message: 'clientEventId должен быть uuid' })
  clientEventId?: string;
}
