import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BooksService, MAX_BOOK_BYTES } from './books.service';
import { UpdateProgressDto } from './dto/update-progress.dto';

/**
 * Библиотека книг и чтение. Префикс `books` → итоговый путь `/api/books/...`.
 *
 * Все эндпоинты под JWT (`JwtAuthGuard` на контроллере, как в users/files):
 * книги — личная библиотека, анонимно их не видно. Формат ошибок —
 * `{ code, message }`: `code` для логики, `message` — готовый текст для интерфейса.
 *
 *   POST   /api/books                       multipart `file` → книга + главы
 *   GET    /api/books                       библиотека (с процентом прочитанного)
 *   GET    /api/books/:id                   метаданные + оглавление (без тела глав)
 *   GET    /api/books/:id/chapters/:index   одна глава `{ index, title, html, length, total }`
 *   GET    /api/books/:id/progress          текущая позиция
 *   PATCH  /api/books/:id/progress          сохранить позицию `{ chapterIndex, charOffset, percent }`
 *   DELETE /api/books/:id                   мягкое удаление
 */
@Controller('books')
@UseGuards(JwtAuthGuard)
export class BooksController {
  constructor(private readonly booksService: BooksService) {}

  /**
   * Загрузка книги (multipart, поле `file`, до 25 МБ).
   *
   * Лимит размера стоит в двух местах: у multer (обрывает чтение тела запроса)
   * и в сервисе (страховка на случай другого источника файла).
   */
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BOOK_BYTES } }))
  upload(@UploadedFile() file: Express.Multer.File) {
    return this.booksService.importBook(file);
  }

  @Get()
  list() {
    return this.booksService.list();
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.booksService.getDetail(id);
  }

  @Get(':id/chapters/:index')
  chapter(
    @Param('id', ParseIntPipe) id: number,
    @Param('index', ParseIntPipe) index: number,
  ) {
    return this.booksService.getChapter(id, index);
  }

  @Get(':id/progress')
  progress(@Param('id', ParseIntPipe) id: number) {
    return this.booksService.getProgress(id);
  }

  @Patch(':id/progress')
  saveProgress(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateProgressDto) {
    return this.booksService.saveProgress(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.booksService.remove(id);
  }
}
