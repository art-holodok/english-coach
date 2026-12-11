import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { SettingsService, settingsResponse, type SettingsResponse } from './settings.service';
import { UpdateSettingsDto } from './dto/update-settings.dto';

/**
 * Пользовательские настройки. Префикс `settings` → `/api/settings/...`.
 *
 * Все ручки под JWT: настройки — данные владельца (`30-ai-and-agents.md`:
 * под пользователем остаются цели, методика и ручные пометки; FSRS-состояние
 * и статистика — производные и правятся автоматикой).
 *
 *   GET   /api/settings   → `{ cards: { newPerDay }, chat: { coaching },
 *                             drills: { last }, llm: { brain, chat, catalog } }`
 *   PATCH /api/settings   → то же после частичного обновления
 *
 * `chat.coaching` — тумблер «Разбор» / «Свободный разговор»: во втором режиме
 * промпт репетитора не получает «темы в фокусе» и правила коррекции (D29).
 * `drills.last` (`{ код темы: 'YYYY-MM-DD' }`) клиент не правит — это отметки
 * сервера после отработки, поэтому в `PATCH` их нет.
 *
 * `llm` — выбранные владельцем модели: `brain` («мозг программы»: разбор ошибок
 * и извлечение лексики) и `chat` (общение и задания). Каталог вариантов
 * (`llm.catalog`) приходит **только в ответе**: фронтенд строит селекторы из
 * него и своей копии списка не держит. `PATCH` проверяет выбор: чужой id → 400,
 * платная модель → `llm_paid_model_forbidden` (как у шлюза), модель без строгого
 * JSON в роли `brain` → 400.
 */
@Controller('settings')
@UseGuards(JwtAuthGuard)
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  async get(): Promise<SettingsResponse> {
    return settingsResponse(await this.settingsService.get());
  }

  @Patch()
  async update(@Body() dto: UpdateSettingsDto): Promise<SettingsResponse> {
    return settingsResponse(await this.settingsService.update(dto));
  }
}
