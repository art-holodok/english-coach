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
import { ChatLexemeExtractionService } from './lexeme-extraction.service';
import { ChatService } from './chat.service';
import {
  CreateMessageDto,
  CreateSessionDto,
  ListSessionsQueryDto,
  UpdateSessionDto,
} from './dto/session.dto';

/**
 * Занятия с репетитором. Префикс `sessions` → итоговый путь `/api/sessions/...`.
 *
 * Все ручки под JWT: история занятий — личные данные владельца, а отправка
 * реплики тратит дневной лимит токенов.
 *
 *   POST   /api/sessions                 новое занятие (201)
 *   GET    /api/sessions?limit&offset    список: заголовок, дата, число реплик,
 *                                        всего и за неделю (`weekCount`)
 *   GET    /api/sessions/:id             занятие + сообщения по порядку
 *   PATCH  /api/sessions/:id             переименование (только `title`)
 *   DELETE /api/sessions/:id             мягкое удаление
 *   POST   /api/sessions/:id/messages    реплика → ответ репетитора потоком SSE
 *   POST   /api/sessions/:id/lexeme-candidates
 *                                        слова и чанки из занятия → предпросмотр
 *                                        (в словарь ничего не пишет)
 *
 * Ручка `messages` отвечает `text/event-stream`, а не JSON: события `start`,
 * `delta`, `done`, `error` (см. `chat/sse.ts` и `apps/frontend/app/utils/chat.ts`).
 * Ошибки **до** открытия потока (нет занятия, кривое тело) приходят обычным
 * JSON-ответом — клиент ещё не начал читать поток.
 */
@Controller('sessions')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly extraction: ChatLexemeExtractionService,
  ) {}

  @Post()
  create(@Body() dto: CreateSessionDto) {
    return this.chatService.create(dto);
  }

  @Get()
  list(@Query() query: ListSessionsQueryDto) {
    return this.chatService.list(query);
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.chatService.detail(id);
  }

  @Patch(':id')
  rename(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSessionDto) {
    return this.chatService.rename(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.chatService.remove(id);
  }

  /**
   * Кандидаты в словарь из занятия: слова и чанки 2–4 слова с переводом и
   * реальным предложением-контекстом.
   *
   * **Ничего не создаёт** — только читает занятие, зовёт модель и пишет журнал
   * `llm_calls` (`purpose: 'extract'`). Сохранение делает клиент по одному
   * `POST /api/lexemes` после предпросмотра: там дедупликация и карточки.
   *
   * Ответ — `{ candidates, emptyReason }`; пустое занятие и «модель ничего не
   * нашла» это `200` с пустым списком, отказ модели — `{ code, message }` с
   * `503`/`429`/`502` (см. `ChatLexemeExtractionService`). `200`, а не `201`:
   * ничего не создаётся.
   */
  @Post(':id/lexeme-candidates')
  @HttpCode(200)
  extractLexemes(@Param('id', ParseIntPipe) id: number) {
    return this.extraction.extract(id);
  }

  /**
   * Реплика ученика → ответ модели потоком.
   *
   * `@Res()` без `passthrough`: поток пишем сами (заголовки, события, закрытие),
   * иначе Nest попытается сериализовать объект и поток превратится в JSON.
   */
  @Post(':id/messages')
  async send(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateMessageDto,
    @Res() res: Response,
  ): Promise<void> {
    await this.chatService.streamReply(id, dto, res);
  }
}
