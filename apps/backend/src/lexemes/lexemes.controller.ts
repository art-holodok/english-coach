import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { LexemesService } from './lexemes.service';
import { CreateLexemeDto } from './dto/create-lexeme.dto';
import { UpdateLexemeDto } from './dto/update-lexeme.dto';
import { ListLexemesQueryDto } from './dto/list-lexemes-query.dto';

/**
 * Словарь: список слов и чанков, ручное добавление, правка, удаление.
 * Префикс `lexemes` → итоговый путь `/api/lexemes/...`.
 *
 * Все эндпоинты под JWT (`JwtAuthGuard` на контроллере, как в books/users):
 * словарь — личные данные. Формат ошибок — `{ code, message }`.
 *
 *   GET    /api/lexemes       список: поиск, фильтры, сортировка, limit/offset
 *   GET    /api/lexemes/word-of-day  одно слово для блока «Слово дня» (или `null`)
 *   POST   /api/lexemes       слово из книги → 201 / 200 (уже было);
 *                             ручное слово (без `sourceBookId`) — так же
 *   PATCH  /api/lexemes/:id   правка перевода и контекста (`text` неизменяем)
 *   DELETE /api/lexemes/:id   мягкое удаление (карточки уходят из очереди)
 *
 * Экран раздела — `/dictionary` (`apps/frontend/app/pages/dictionary/`).
 */
@Controller('lexemes')
@UseGuards(JwtAuthGuard)
export class LexemesController {
  constructor(private readonly lexemesService: LexemesService) {}

  /**
   * Добавить слово. Статус ответа различает «создали» и «уже было»:
   * 201 — новая строка, 200 — существующая (повторная отправка той же формы).
   * В теле есть `existing` — клиенту не нужно смотреть на код ответа.
   */
  @Post()
  async create(
    @Body() dto: CreateLexemeDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const result = await this.lexemesService.create(dto);
    response.status(result.created ? 201 : 200);
    return { ...result.item, existing: !result.created };
  }

  @Get()
  list(@Query() query: ListLexemesQueryDto) {
    return this.lexemesService.list(query);
  }

  /**
   * «Слово дня» для главной: `{ text, translation, context }` или `null` (словарь пуст).
   * Маршрута `:id` в этом контроллере нет, поэтому `word-of-day` ни с чем не
   * конфликтует и листание не ломает.
   */
  @Get('word-of-day')
  wordOfDay() {
    return this.lexemesService.wordOfDay();
  }

  /** Правка: только перевод и контекст (см. `UpdateLexemeDto`). */
  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateLexemeDto) {
    return this.lexemesService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.lexemesService.remove(id);
  }
}
