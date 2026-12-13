import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookEntity } from '../books/entities/book.entity';
import { CardsModule } from '../cards/cards.module';
import { LlmModule } from '../llm/llm.module';
import { ProfileModule } from '../profile/profile.module';
import { SettingsModule } from '../settings/settings.module';
import { LexemeEntity } from './entities/lexeme.entity';
import { LexemeCandidatesService } from './lexeme-candidates.service';
import { LexemesController } from './lexemes.controller';
import { LexemesService } from './lexemes.service';

/**
 * Словарь слов из книг (`lexemes`).
 *
 * `BookEntity` нужен сервису только для проверки источника: слово нельзя
 * добавить из несуществующей или удалённой книги. `CardsModule` — чтобы при
 * появлении слова сразу появлялись его карточки повторения (D20).
 *
 * `LexemeCandidatesService` (извлечение лексики из текста) экспортируется:
 * занятие (`ChatModule`) и сочинение (`EssaysModule`) ходят в него с разным
 * источником, а промпт, пост-обработка и отметки словаря живут здесь одни.
 * Отсюда `LlmModule`/`ProfileModule`/`SettingsModule`: кандидатов предлагает
 * «мозг программы» (`settings.llm.brain`) с учётом профиля, напрямую к
 * провайдеру код не ходит (D27).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([LexemeEntity, BookEntity]),
    CardsModule,
    LlmModule,
    ProfileModule,
    SettingsModule,
  ],
  controllers: [LexemesController],
  providers: [LexemesService, LexemeCandidatesService],
  exports: [LexemesService, LexemeCandidatesService],
})
export class LexemesModule {}
