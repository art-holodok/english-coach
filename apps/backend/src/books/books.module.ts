import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookEntity } from './entities/book.entity';
import { BookChapterEntity } from './entities/book-chapter.entity';
import { ReadingProgressEntity } from './entities/reading-progress.entity';
import { ReadingEventEntity } from './entities/reading-event.entity';
import { BooksController } from './books.controller';
import { BooksService } from './books.service';

/**
 * Библиотека книг: загрузка EPUB/FB2, главы, прогресс чтения и журнал
 * дочитанных глав (`reading_events`) — из него «План» считает модуль `reading`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      BookEntity,
      BookChapterEntity,
      ReadingProgressEntity,
      ReadingEventEntity,
    ]),
  ],
  controllers: [BooksController],
  providers: [BooksService],
  exports: [BooksService],
})
export class BooksModule {}
