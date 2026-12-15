import { Body, Controller, Get, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AddTimeDto } from './dto/add-time.dto';
import { UpdatePlannerGoalDto } from './dto/update-goal.dto';
import { PlannerService, type PlannerStats } from './planner.service';
import type { PlannerSettings } from '../settings/settings.service';

/**
 * «План» (этап 8.1). Префикс `planner` → `/api/planner/...`.
 *
 * Все ручки под JWT (`@UseGuards(JwtAuthGuard)`, как `settings` и `exercises`):
 * это данные владельца — сколько он занимался и какую цель себе поставил.
 * Публичных среди них нет: в отличие от `app-opens` (счётчик открытий пишет ещё
 * не залогиненный браузер), активность меряется только внутри приложения.
 *
 *   GET   /api/planner/stats  → `{ today, goal, days[7], streak, daysWithoutStudy, opens }`
 *   POST  /api/planner/time   → `{ ok, day, module, seconds }` — прибавляет секунды
 *                                к сегодняшнему локальному дню сервера
 *   GET   /api/planner/goal   → `{ dailyIntensity, mix }`
 *   PATCH /api/planner/goal   → то же после частичного обновления
 *
 * Интенсивность и время — разные вещи: интенсивность сервер считает сам по
 * существующим таблицам (`reviews`, `exercise_attempts`, `drill_attempts`,
 * `essays`, `session_messages`), а время присылает клиент — его ниоткуда не
 * вывести. `PATCH /goal` проверяет границы и сумму микса; при ошибке — `400` с
 * русским сообщением.
 */
@Controller('planner')
@UseGuards(JwtAuthGuard)
export class PlannerController {
  constructor(private readonly plannerService: PlannerService) {}

  /** Статистика: сегодня, неделя по дням (интенсивность + минуты), серия, пропуски. */
  @Get('stats')
  stats(): Promise<PlannerStats> {
    return this.plannerService.getStats();
  }

  /** Прибавить секунды активности к сегодняшнему дню (тело: `{ module, seconds }`). */
  @Post('time')
  addTime(@Body() dto: AddTimeDto) {
    return this.plannerService.addTime(dto);
  }

  /** Текущая цель: дневная интенсивность и доли разделов. */
  @Get('goal')
  goal(): Promise<PlannerSettings> {
    return this.plannerService.getGoal();
  }

  /** Частичное обновление цели (`dailyIntensity` и/или `mix`). */
  @Patch('goal')
  updateGoal(@Body() dto: UpdatePlannerGoalDto): Promise<PlannerSettings> {
    return this.plannerService.updateGoal(dto);
  }
}
