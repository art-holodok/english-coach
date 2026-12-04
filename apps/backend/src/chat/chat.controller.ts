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
 *
 * Последняя ручка отвечает `text/event-stream`, а не JSON: события `start`,
 * `delta`, `done`, `error` (см. `chat/sse.ts` и `apps/frontend/app/utils/chat.ts`).
 * Ошибки **до** открытия потока (нет занятия, кривое тело) приходят обычным
 * JSON-ответом — клиент ещё не начал читать поток.
 */
@Controller('sessions')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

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
