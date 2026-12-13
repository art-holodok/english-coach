import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ErrorsModule } from '../errors/errors.module';
import { LexemeEntity } from '../lexemes/entities/lexeme.entity';
import { LlmModule } from '../llm/llm.module';
import { SettingsModule } from '../settings/settings.module';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';
import { CardEntity } from './entities/card.entity';
import { ReviewEntity } from './entities/review.entity';

/**
 * Карточки повторения (D20: лексема первична, карточка производная).
 *
 * `LexemeEntity` нужен только на чтение (очередь, бэкфилл, промпт продукции) —
 * поэтому здесь репозиторий, а не сервис лексем: обратной зависимости нет, цикла
 * модулей тоже. `CardsService` экспортируется: сервис лексем зовёт
 * `ensureForLexeme`, когда слово появилось или у него появился перевод.
 * `ErrorsModule` — для хука продуктивной оценки: `DistillService` пишет ошибки
 * письма в журнал (D29), а `ErrorTopicsService` даёт справочник тем для промпта
 * (`production.prompt.ts`). `LlmModule` — оценка смысла через шлюз.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([CardEntity, ReviewEntity, LexemeEntity]),
    SettingsModule,
    ErrorsModule,
    LlmModule,
  ],
  controllers: [CardsController],
  providers: [CardsService],
  exports: [CardsService],
})
export class CardsModule {}
