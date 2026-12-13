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
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CreateEssayDto,
  ListEssaysQueryDto,
  SubmitEssayDto,
  UpdateEssayDto,
} from './dto/essay.dto';
import { EssaysService } from './essays.service';

/**
 * Сочинения (этап 6). Префикс `essays` → `/api/essays/...`.
 *
 * Все ручки под JWT: текст сочинения — личные данные владельца, да и в модель
 * уходит именно он.
 *
 *   POST   /api/essays/topic               тема + подсказка + объём от репетитора
 *   GET    /api/essays                     список: тема, дата, статус, число ошибок
 *   POST   /api/essays                     новый черновик (тема обязательна)
 *   GET    /api/essays/:id                 сочинение + разбор (ошибки с подписями)
 *   PATCH  /api/essays/:id                 правка черновика (только `draft`)
 *   DELETE /api/essays/:id                 удалить сочинение со следами разбора
 *   POST   /api/essays/:id/submit          отправить на разбор (202-подобно: статус
 *                                          `submitted`, разбор идёт фоном)
 *   POST   /api/essays/:id/lexeme-candidates  слова из сочинения → предпросмотр
 *
 * Почему `submit` отвечает 200, а не 202: клиент сразу показывает статус
 * «отправлено» с тем же телом, что и `GET /api/essays/:id`, — ему не нужно
 * делать второй запрос, чтобы узнать `distillJobId`/статус. Модель при этом
 * всё равно не ждём: задачу разбирает фоновый воркер `DistillService`.
 *
 * Старый `POST /api/progress/essay` продолжает работать для совместимости
 * (`errors/progress.controller.ts`), но новый экран ходит только сюда.
 */
@Controller('essays')
@UseGuards(JwtAuthGuard)
export class EssaysController {
  constructor(private readonly essays: EssaysService) {}

  /** Тема от репетитора по профилю. Без модели — `503`, на экране ручной ввод. */
  @Post('topic')
  @HttpCode(200)
  topic() {
    return this.essays.topic();
  }

  @Get()
  list(@Query() query: ListEssaysQueryDto) {
    return this.essays.list(query);
  }

  @Post()
  create(@Body() dto: CreateEssayDto) {
    return this.essays.create(dto);
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.essays.detail(id);
  }

  /** Правка черновика. Отправленное сочинение → `409` (текст заморожен). */
  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateEssayDto) {
    return this.essays.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.essays.remove(id);
  }

  /**
   * Отправить на разбор. Короткий текст → `400`, уже разобранное → `409`,
   * `force: true` — «Разобрать снова» (новая задача разбора).
   */
  @Post(':id/submit')
  @HttpCode(200)
  submit(@Param('id', ParseIntPipe) id: number, @Body() dto: SubmitEssayDto) {
    return this.essays.submit(id, dto);
  }

  /**
   * Слова из сочинения: тот же контракт, что у занятия
   * (`POST /api/sessions/:id/lexeme-candidates`) — один диалог предпросмотра.
   */
  @Post(':id/lexeme-candidates')
  @HttpCode(200)
  lexemeCandidates(@Param('id', ParseIntPipe) id: number) {
    return this.essays.lexemeCandidates(id);
  }
}
