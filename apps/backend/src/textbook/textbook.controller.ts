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
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AttemptTextbookDto,
  CreateTextbookExerciseDto,
  ParseTextbookDto,
  UpdateTextbookExerciseDto,
} from './dto/textbook.dto';
import { TextbookService } from './textbook.service';

/**
 * Учебниковые упражнения (Мёрфи, D32, этап 10.2). Префикс `textbook-exercises`
 * → `/api/textbook-exercises/...`.
 *
 * Все ручки под JWT: упражнения и история попыток — личные данные владельца,
 * да и в модель уходит вставленный им текст учебника.
 *
 *   POST   /api/textbook-exercises/parse         текст → черновик (модель, не сохраняется)
 *   GET    /api/textbook-exercises               список (свежие сверху, ≤100)
 *   POST   /api/textbook-exercises               создать из черновика → 201, с ответами
 *   GET    /api/textbook-exercises/:id           для прохождения — **без ответов**
 *   GET    /api/textbook-exercises/:id/manage    для правки — с ответами/альтернативами
 *   PATCH  /api/textbook-exercises/:id           частичная правка → 200, с ответами
 *   DELETE /api/textbook-exercises/:id           удалить упражнение и его попытки
 *   POST   /api/textbook-exercises/:id/attempt   проверка ответов + запись попытки
 *
 * Почему `GET /:id` не отдаёт эталоны: проверка только на сервере, иначе
 * упражнение превращается в переписывание готового ответа. Эталоны приходят в
 * разборе попытки — уже после того, как ученик ответил.
 */
@Controller('textbook-exercises')
@UseGuards(JwtAuthGuard)
export class TextbookController {
  constructor(private readonly textbook: TextbookService) {}

  /**
   * Разобрать текст учебника моделью. Черновик **не сохраняется** — экран
   * показывает предпросмотр, владелец проверяет и сохраняет через `POST /`.
   * Деградация модели — русская ошибка `502`/`503`/`429`, не `500`.
   */
  @Post('parse')
  @HttpCode(200)
  parse(@Body() dto: ParseTextbookDto) {
    return this.textbook.parse(dto);
  }

  /** Список упражнений: счётчики и лучший результат по попыткам. */
  @Get()
  list() {
    return this.textbook.list();
  }

  /** Создать упражнение из черновика (та же валидация, что у разбора). */
  @Post()
  create(@Body() dto: CreateTextbookExerciseDto) {
    return this.textbook.create(dto);
  }

  /** Для правки/просмотра: пункты с эталонами и альтернативами. */
  @Get(':id/manage')
  manage(@Param('id', ParseIntPipe) id: number) {
    return this.textbook.manage(id);
  }

  /** Для прохождения: пункты **без** `answers`/`alternatives`. */
  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.textbook.view(id);
  }

  /** Частичная правка: `title`/`source`/`instruction`/`bank`/`items`. */
  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateTextbookExerciseDto) {
    return this.textbook.update(id, dto);
  }

  /** Физическое удаление упражнения вместе с его попытками. */
  @Delete(':id')
  @HttpCode(200)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.textbook.remove(id);
  }

  /**
   * Проверка попытки. Идемпотентна по `attemptId`: повторная отправка того же
   * результата возвращает записанный разбор и не плодит строки в
   * `textbook_attempts`.
   */
  @Post(':id/attempt')
  attempt(@Param('id', ParseIntPipe) id: number, @Body() dto: AttemptTextbookDto) {
    return this.textbook.attempt(id, dto);
  }
}
