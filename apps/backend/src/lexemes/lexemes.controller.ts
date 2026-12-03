import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { LexemesService } from './lexemes.service';
import { CreateLexemeDto } from './dto/create-lexeme.dto';
import { ListLexemesQueryDto } from './dto/list-lexemes-query.dto';

/**
 * Словарь слов из книг. Префикс `lexemes` → итоговый путь `/api/lexemes/...`.
 *
 * Все эндпоинты под JWT (`JwtAuthGuard` на контроллере, как в books/users):
 * словарь — личные данные. Формат ошибок — `{ code, message }`.
 *
 *   POST   /api/lexemes        слово из книги → 201 (новая строка) / 200 (уже была)
 *   GET    /api/lexemes        список без удалённых, свежие сверху, limit/offset
 *   DELETE /api/lexemes/:id    мягкое удаление
 *
 * Экрана словаря в этой задаче нет: он появится вместе с карточками (этап 3),
 * но данные уже полные.
 */
@Controller('lexemes')
@UseGuards(JwtAuthGuard)
export class LexemesController {
  constructor(private readonly lexemesService: LexemesService) {}

  /**
   * Добавить слово. Статус ответа различает «создали» и «уже было»:
   * 201 — новая строка, 200 — существующая (тот же тап по тому же слову).
   */
  @Post()
  async create(
    @Body() dto: CreateLexemeDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const result = await this.lexemesService.create(dto);
    response.status(result.created ? 201 : 200);
    return result.item;
  }

  @Get()
  list(@Query() query: ListLexemesQueryDto) {
    return this.lexemesService.list(query);
  }

  @Delete(':id')
  @HttpCode(200)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.lexemesService.remove(id);
  }
}
