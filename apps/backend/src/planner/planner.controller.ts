import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AddTimeDto } from './dto/add-time.dto';
import { UpdatePlannerGoalDto } from './dto/update-goal.dto';
import { UpdatePlannerPlanDto } from './dto/update-plan.dto';
import { PlannerService, type PlannerGoal, type PlannerStats } from './planner.service';
import type { PlannerPlan, PlannerProposal } from './planner.plan';

/**
 * «План» (этапы 8.1 + 8.2). Префикс `planner` → `/api/planner/...`.
 *
 * Все ручки под JWT (`@UseGuards(JwtAuthGuard)`, как `settings` и `exercises`):
 * это данные владельца — сколько он занимался, какую цель себе поставил и зачем
 * учит язык. Публичных среди них нет: в отличие от `app-opens` (счётчик
 * открытий пишет ещё не залогиненный браузер), активность меряется только внутри
 * приложения.
 *
 *   GET   /api/planner/stats        → `{ today, goal, days[7], streak,
 *                                        daysWithoutStudy, opens, drift }`
 *   POST  /api/planner/time         → `{ ok, day, module, seconds }` — прибавляет
 *                                      секунды к сегодняшнему локальному дню сервера
 *   GET   /api/planner/goal         → `{ dailyIntensity, mix }`
 *   PATCH /api/planner/goal         → то же после частичного обновления
 *   GET   /api/planner/plan         → анкета «зачем вы учите язык» (`skills` —
 *                                      приоритеты 0..10) + `proposed`
 *   PATCH /api/planner/plan         → анкета после частичного обновления
 *   POST  /api/planner/plan/propose → `{ dailyIntensity, mix, rationale, generatedAt }`
 *                                      — предложение модели (только черновик)
 *                                      со статусом `200`: ручка ничего не создаёт,
 *                                      а возвращает расчёт (дефолт Nest для
 *                                      `POST` — `201` — здесь был бы неверен)
 *
 * Интенсивность и время — разные вещи: интенсивность сервер считает сам по
 * существующим таблицам (`reviews`, `exercise_attempts`, `drill_attempts`,
 * `essays`, `session_messages`), а время присылает клиент — его ниоткуда не
 * вывести. `PATCH /goal` и `PATCH /plan` проверяют свои границы; при ошибке —
 * `400` с русским сообщением.
 *
 * **Предложение не применяется само:** `propose` пишет только `plan.proposed`, а
 * цель меняется исключительно `PATCH /goal` после подтверждения владельца.
 */
@Controller('planner')
@UseGuards(JwtAuthGuard)
export class PlannerController {
  constructor(private readonly plannerService: PlannerService) {}

  /** Статистика: сегодня, неделя по дням, серия, пропуски, дрейф цели. */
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
  goal(): Promise<PlannerGoal> {
    return this.plannerService.getGoal();
  }

  /** Частичное обновление цели (`dailyIntensity` и/или `mix`). */
  @Patch('goal')
  updateGoal(@Body() dto: UpdatePlannerGoalDto): Promise<PlannerGoal> {
    return this.plannerService.updateGoal(dto);
  }

  /** Анкета «зачем вы учите язык» и последнее предложение модели. */
  @Get('plan')
  plan(): Promise<PlannerPlan> {
    return this.plannerService.getPlan();
  }

  /** Частичное обновление ответов анкеты (`kind`, `targetLevel`, `deadline`, `minutesPerDay`, `skills`). */
  @Patch('plan')
  updatePlan(@Body() dto: UpdatePlannerPlanDto): Promise<PlannerPlan> {
    return this.plannerService.updatePlan(dto);
  }

  /**
   * Предложение плана моделью по профилю, анкете и факту двух недель.
   *
   * `@HttpCode(200)`: ручка ничего не создаёт — она возвращает расчёт, поэтому
   * `201` (дефолт Nest для `POST`) здесь неверен и расходился с контрактом.
   */
  @Post('plan/propose')
  @HttpCode(200)
  propose(): Promise<PlannerProposal> {
    return this.plannerService.proposePlan();
  }
}
