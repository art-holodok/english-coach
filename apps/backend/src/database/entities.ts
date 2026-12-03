import { UserEntity } from '../users/entities/user.entity';
import { FileEntity } from '../files/entities/file.entity';
import { AppOpenEntity } from '../app-opens/entities/app-open.entity';
import { BookEntity } from '../books/entities/book.entity';
import { BookChapterEntity } from '../books/entities/book-chapter.entity';
import { ReadingProgressEntity } from '../books/entities/reading-progress.entity';
import { LexemeEntity } from '../lexemes/entities/lexeme.entity';
import { CardEntity } from '../cards/entities/card.entity';
import { ReviewEntity } from '../cards/entities/review.entity';
import { SettingEntity } from '../settings/entities/setting.entity';
import { LlmCallEntity } from '../llm/entities/llm-call.entity';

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
  LexemeEntity,
  CardEntity,
  ReviewEntity,
  SettingEntity,
  LlmCallEntity,
];