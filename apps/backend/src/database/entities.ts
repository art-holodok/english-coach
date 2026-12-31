import { UserEntity } from '../users/entities/user.entity';
import { FileEntity } from '../files/entities/file.entity';
import { AppOpenEntity } from '../app-opens/entities/app-open.entity';
import { BookEntity } from '../books/entities/book.entity';
import { BookChapterEntity } from '../books/entities/book-chapter.entity';
import { ReadingProgressEntity } from '../books/entities/reading-progress.entity';
import { ReadingEventEntity } from '../books/entities/reading-event.entity';
import { LexemeEntity } from '../lexemes/entities/lexeme.entity';
import { CardEntity } from '../cards/entities/card.entity';
import { ReviewEntity } from '../cards/entities/review.entity';
import { SettingEntity } from '../settings/entities/setting.entity';
import { LlmCallEntity } from '../llm/entities/llm-call.entity';
import { LearnerProfileEntity } from '../profile/entities/learner-profile.entity';
import { SessionEntity } from '../chat/entities/session.entity';
import { SessionMessageEntity } from '../chat/entities/session-message.entity';
import { ErrorTopicEntity } from '../errors/entities/error-topic.entity';
import { ErrorEventEntity } from '../errors/entities/error-event.entity';
import { ProgressSnapshotEntity } from '../errors/entities/progress-snapshot.entity';
import { DistillJobEntity } from '../errors/entities/distill-job.entity';
import { DrillAttemptEntity } from '../errors/entities/drill-attempt.entity';
import { ThemeProfileEntity } from '../theme-profiles/entities/theme-profile.entity';
import { TranslationEntity } from '../translation/entities/translation.entity';
import { EssayEntity } from '../essays/entities/essay.entity';
import { ExerciseRecipeEntity } from '../exercises/entities/exercise-recipe.entity';
import { ExerciseAttemptEntity } from '../exercises/entities/exercise-attempt.entity';
import { TextbookExerciseEntity } from '../textbook/entities/textbook-exercise.entity';
import { TextbookAttemptEntity } from '../textbook/entities/textbook-attempt.entity';
import { PlannerActivityTimeEntity } from '../planner/entities/activity-time.entity';
import { ScenarioExerciseEntity } from '../scenario-exercises/entities/scenario-exercise.entity';
import { ScenarioAttemptEntity } from '../scenario-exercises/entities/scenario-attempt.entity';

/**
 * Единый список сущностей — используется в DatabaseModule (Nest),
 * standalone DataSource (TypeORM CLI) и в reset-db.ts.
 * Добавляйте новые сущности сюда, а не в отдельных модулях.
 */
export const ENTITIES = [
  UserEntity,
  FileEntity,
  AppOpenEntity,
  BookEntity,
  BookChapterEntity,
  ReadingProgressEntity,
  // Журнал дочитанных глав (этап 9): «План» считает чтение как модуль.
  ReadingEventEntity,
  LexemeEntity,
  CardEntity,
  ReviewEntity,
  SettingEntity,
  LlmCallEntity,
  LearnerProfileEntity,
  SessionEntity,
  SessionMessageEntity,
  // Ошибки и прогресс (D29): справочник тем, журнал событий, недельные срезы и
  // «очередь» фонового разбора.
  ErrorTopicEntity,
  ErrorEventEntity,
  ProgressSnapshotEntity,
  DistillJobEntity,
  // Мини-отработки: попытки по темам (идемпотентность, статус «закрыто»).
  DrillAttemptEntity,
  // Профили вида (кастомизация темы, D30): до 3 на пользователя.
  ThemeProfileEntity,
  // Кэш переводов читалки (предложение/абзац): один текст — одна строка.
  TranslationEntity,
  // Сочинения (этап 6): текст владельца, тема, статус разбора и отзыв модели.
  // Ошибки сочинения живут в `error_events` (`source = 'essay'`).
  EssayEntity,
  // Упражнения на чанках (D22, этап 7): рецепты-данные (`steps_json` + рендерер
  // из набора примитивов) и история ответов построчно (идемпотентность по
  // `(attempt_id, item_id)`).
  ExerciseRecipeEntity,
  ExerciseAttemptEntity,
  // Учебниковые упражнения (Мёрфи, D32, этап 10.2): сами упражнения (JSON
  // пунктов и банка слов) и попытки (идемпотентность по `attempt_id`, вклад в
  // «План» как `exercises`).
  TextbookExerciseEntity,
  TextbookAttemptEntity,
  // Конструктор сценария (D32, этап 10.3): сценарий (этапы + общие пункты в
  // `stages_json`) и попытки (идемпотентность по `attempt_id`, вклад в «План»
  // как `exercises` — 3 балла за попытку).
  ScenarioExerciseEntity,
  ScenarioAttemptEntity,
  // «План» (этап 8.1): агрегат «сколько секунд активности в модуле за день».
  // Интенсивность сюда не попадает — она считается из таблиц модулей.
  PlannerActivityTimeEntity,
];
