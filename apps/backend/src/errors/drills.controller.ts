import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DrillsService } from './drills.service';
import { AttemptDrillDto, DrillTasksQueryDto } from './dto/drill.dto';

/**
 * Мини-отработки на своих ошибках (D29). Префикс `drills` → `/api/drills/...`.
 *
 * Все ручки под JWT: задания собираются из личного журнала ошибок, а попытка
 * пишет в него события — это данные владельца, не общие.
 *
 *   GET  /api/drills?topic=<code>   до 5 заданий темы (без правильных ответов)
 *   GET  /api/drills/today          карточка «Отработать 5 минут» для «Сегодня»
 *   POST /api/drills/attempt        проверка ответов, события, отметка дня
 *
 * Почему `GET` не отдаёт `correction`: проверка — на сервере, иначе упражнение
 * превращается в переписывание готового ответа. Правильный вариант приходит в
 * ответе попытки — уже после того, как ученик ответил.
 */
@Controller('drills')
@UseGuards(JwtAuthGuard)
export class DrillsController {
  constructor(private readonly drills: DrillsService) {}

  /** Что показать карточкой на «Сегодня»: тема и отработана ли она уже. */
  @Get('today')
  today() {
    return this.drills.today();
  }

  /** Задания отработки по теме. */
  @Get()
  tasks(@Query() query: DrillTasksQueryDto) {
    return this.drills.tasks(query.topic);
  }

  /**
   * Проверка попытки. Идемпотентна по `(topic, startedAt)`: повторная отправка
   * того же результата возвращает записанный ответ и не задваивает события.
   */
  @Post('attempt')
  attempt(@Body() dto: AttemptDrillDto) {
    return this.drills.attempt(dto);
  }
}
