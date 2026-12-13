import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { LEGACY_ESSAY_TOPIC } from '../essays/essay.limits';
import { EssayEntity } from '../essays/entities/essay.entity';
import { DistillService } from './distill.service';
import { DISTILL_TEXT_MAX, countWords } from './distill.prompt';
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
 *   POST /api/progress/essay               легаси: поставить разбор сочинения (source=essay)
 *
 * Статистика — производная величина: ничего не редактируется руками, всё
 * считается из `error_events` (`progress.service.ts`). Ручка сочинения отвечает
 * сразу (202): разбор идёт фоном, `await` дистилляции в HTTP-хендлере запрещён —
 * иначе ответ ждал бы бесплатную модель.
 *
 * **Легаси-ручка сочинения** (`POST /api/progress/essay`) остаётся для старых
 * клиентов и работает как раньше: текст уходит в разбор, ошибки — в прогресс.
 * Отличие одно: теперь текст сохраняется в `essays` (раньше он жил только в
 * задаче разбора и терялся), поэтому у легаси-сочинения появляется строка с
 * темой «Сочинение без темы» и его можно открыть на новом экране. `sourceId` в
 * ответе — id этой строки: старый клиент его не использует, а id больше не
 * выдаётся «на глаз» из журнала задач.
 */
@Controller('progress')
@UseGuards(JwtAuthGuard)
export class ProgressController {
  constructor(
    private readonly progress: ProgressService,
    private readonly distill: DistillService,
    @InjectRepository(EssayEntity)
    private readonly essays: Repository<EssayEntity>,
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
   * Постановка разбора сочинения (`source = 'essay'`) — совместимость.
   *
   * Тема не приходит (старый контракт — только текст), поэтому строка создаётся
   * с подписью «Сочинение без темы». Ответ — 202 и id источника: экран не ждёт
   * модель, ошибки появятся в прогрессе сами.
   */
  @Post('essay')
  @HttpCode(202)
  async essay(@Body() dto: CreateEssayDistillDto) {
    const text = String(dto.text ?? '').trim().slice(0, DISTILL_TEXT_MAX);

    const essay = await this.essays.save(
      this.essays.create({
        topic: LEGACY_ESSAY_TOPIC,
        topicSource: 'manual',
        text,
        wordCount: countWords(text),
        status: 'submitted',
      }),
    );

    const queued = await this.distill.enqueueEssay(essay.id, text);
    if (queued.jobId) {
      await this.essays.update(essay.id, { distillJobId: queued.jobId, updatedAt: new Date() });
    }

    return { ok: queued.created, source: 'essay', sourceId: essay.id };
  }
}
