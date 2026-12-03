import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DistillService } from './distill.service';
import { ProgressService } from './progress.service';
import { CreateEssayDistillDto, ListErrorsQueryDto } from './dto/progress.dto';

/**
 * Прогресс и журнал ошибок (D29). Префикс `progress` → `/api/progress/...`.
 *
 * Все ручки под JWT: это личные данные владельца (его ошибки и уровень) и текст
 * сочинения, который уходит в модель.
 *
 *   GET  /api/progress                     уровень, фокус, недели, итоги
 *   GET  /api/progress/focus               только «темы в фокусе» (чат и «Сегодня»)
 *   GET  /api/progress/errors?topic&limit&offset   события с примерами
 *   GET  /api/progress/topics              справочник тем с подписями
 *   POST /api/progress/essay               поставить разбор сочинения (source=essay)
 *
 * Статистика — производная величина: ничего не редактируется руками, всё
 * считается из `error_events` (`progress.service.ts`). Ручка сочинения отвечает
 * сразу (202): разбор идёт фоном, `await` дистилляции в HTTP-хендлере запрещён —
 * иначе ответ ждал бы бесплатную модель.
 */
@Controller('progress')
@UseGuards(JwtAuthGuard)
export class ProgressController {
  constructor(
    private readonly progress: ProgressService,
    private readonly distill: DistillService,
  ) {}

  /** Витрина прогресса: уровень, темы в фокусе, недельный график и итоги. */
  @Get()
  overview() {
    return this.progress.overview();
  }

  /** «Темы в фокусе» — то же подмножество, что в витрине. */
  @Get('focus')
  focus() {
    return this.progress.focus();
  }

  /** Журнал ошибок: тема, пример «как было → как надо», источник и дата. */
  @Get('errors')
  errors(@Query() query: ListErrorsQueryDto) {
    return this.progress.errors(query);
  }

  /** Справочник тем: код, подпись по-русски, вес. */
  @Get('topics')
  topics() {
    return this.progress.topicList();
  }

  /**
   * Постановка разбора сочинения (`source = 'essay'`).
   *
   * Таблицы сочинений ещё нет — id выдаёт журнал задач. Ответ — 202 и id
   * источника: экран не ждёт модель, ошибки появятся в прогрессе сами.
   */
  @Post('essay')
  @HttpCode(202)
  async essay(@Body() dto: CreateEssayDistillDto) {
    const queued = await this.distill.enqueueEssay(dto.text);
    return { ok: Boolean(queued), source: 'essay', sourceId: queued?.sourceId ?? null };
  }
}
