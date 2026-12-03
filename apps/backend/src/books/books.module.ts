import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookEntity } from './entities/book.entity';
import { BookChapterEntity } from './entities/book-chapter.entity';
import { ReadingProgressEntity } from './entities/reading-progress.entity';
import { BooksController } from './books.controller';
import { BooksService } from './books.service';

/** Библиотека книг: загрузка EPUB/FB2, главы, прогресс чтения. */
@Module({
  imports: [
    TypeOrmModule.forFeature([BookEntity, BookChapterEntity, ReadingProgressEntity]),
  ],
  controllers: [BooksController],
  providers: [BooksService],
  exports: [BooksService],
})
export class BooksModule {}
