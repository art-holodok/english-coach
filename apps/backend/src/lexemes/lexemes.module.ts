import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookEntity } from '../books/entities/book.entity';
import { CardsModule } from '../cards/cards.module';
import { LexemeEntity } from './entities/lexeme.entity';
import { LexemesController } from './lexemes.controller';
import { LexemesService } from './lexemes.service';

/**
 * Словарь слов из книг (`lexemes`).
 *
 * `BookEntity` нужен сервису только для проверки источника: слово нельзя
 * добавить из несуществующей или удалённой книги. `CardsModule` — чтобы при
 * появлении слова сразу появлялись его карточки повторения (D20).
 */
@Module({
  imports: [TypeOrmModule.forFeature([LexemeEntity, BookEntity]), CardsModule],
  controllers: [LexemesController],
  providers: [LexemesService],
  exports: [LexemesService],
})
export class LexemesModule {}
