import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { SettingsService } from './settings.service';
import { UpdateSettingsDto } from './dto/update-settings.dto';

/**
 * Пользовательские настройки. Префикс `settings` → `/api/settings/...`.
 *
 * Все ручки под JWT: настройки — данные владельца (`30-ai-and-agents.md`:
 * под пользователем остаются цели, методика и ручные пометки; FSRS-состояние
 * и статистика — производные и правятся автоматикой).
 *
 *   GET   /api/settings   → `{ cards: { newPerDay }, chat: { coaching }, drills: { last } }`
 *   PATCH /api/settings   → то же после частичного обновления
 *
 * `chat.coaching` — тумблер «Разбор» / «Свободный разговор»: во втором режиме
 * промпт репетитора не получает «темы в фокусе» и правила коррекции (D29).
 * `drills.last` (`{ код темы: 'YYYY-MM-DD' }`) клиент не правит — это отметки
 * сервера после отработки, поэтому в `PATCH` их нет.
 */
@Controller('settings')
@UseGuards(JwtAuthGuard)
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  get() {
    return this.settingsService.get();
  }

  @Patch()
  update(@Body() dto: UpdateSettingsDto) {
    return this.settingsService.update(dto);
  }
}
