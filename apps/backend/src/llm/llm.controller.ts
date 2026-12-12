import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { LlmService } from './llm.service';
import type { LlmHealthResponse } from './dto/llm-health.dto';

/**
 * Проверка связи с LLM. Префикс `llm` → итоговый путь `/api/llm/health`.
 *
 *   GET /api/llm/health → `{ ok, proxyConfigured, models: [{ id, ok, ms, error? }],
 *                            catalog?: [{ id, ok, ms, error?, inModels, cooling }],
 *                            budget: { used, limit } }`
 *
 * `models` — модели из `LLM_MODELS`, `catalog` — модели выбора на `/settings`:
 * «мёртвый» вариант каталога должен быть виден до жалобы «репетитор молчит». Обе
 * секции — точные пинги (без перебора резервных моделей).
 *
 * Под JWT: ручка тратит токены (короткий «ping» на 1 токен) и раскрывает,
 * какие модели настроены. Ответ сервиса кэшируется на 60 с, поэтому частый
 * healthcheck не жжёт дневной лимит.
 */
@Controller('llm')
@UseGuards(JwtAuthGuard)
export class LlmController {
  constructor(private readonly llmService: LlmService) {}

  @Get('health')
  health(): Promise<LlmHealthResponse> {
    return this.llmService.health();
  }
}
