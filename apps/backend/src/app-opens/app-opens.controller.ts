import { Controller, Get, Post } from '@nestjs/common';
import { AppOpensService } from './app-opens.service';
import { Public } from '../auth/public.decorator';

/**
 * Счётчик открытий приложения. Префикс `app-opens` → `/api/app-opens/...`.
 *
 * Оба эндпоинта публичные (без JWT): открытие приложения отмечает ещё не
 * залогиненный браузер, а статистику читает виджет «открытия за неделю».
 * Персональных данных здесь нет — только факт и время открытия.
 *
 *   POST /api/app-opens        → 201 `{ ok: true }` (тело не читается)
 *   GET  /api/app-opens/stats  → `{ total, week, today, streak, days }`
 */
@Controller('app-opens')
export class AppOpensController {
  constructor(private readonly appOpensService: AppOpensService) {}

  /**
   * Отметить открытие. Тело запроса намеренно не читается: пустой, лишний или
   * битый body не должен ломать запись и не валит сервис — ответ всегда `{ ok: true }`.
   */
  @Public()
  @Post()
  register() {
    return this.appOpensService.register();
  }

  /** Статистика открытий: всего / за 7 дней / за сегодня / серия дней / по дням. */
  @Public()
  @Get('stats')
  stats() {
    return this.appOpensService.getStats();
  }
}
