import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AttemptScenarioDto,
  CreateScenarioExerciseDto,
  ProposeScenarioDto,
} from './dto/scenario.dto';
import { ScenarioExercisesService } from './scenario.service';

/**
 * Конструктор сценария упражнения (D32, этап 10.3). Префикс `scenario-exercises`
 * → `/api/scenario-exercises/...`. Все ручки под JWT: описания, материал и
 * результаты попыток — личные данные владельца, а `propose` тратит токены модели.
 *
 *   POST   /api/scenario-exercises/propose        описание + материал → черновик (200), не сохраняется
 *   GET    /api/scenario-exercises                список с попытками/лучшим %
 *   POST   /api/scenario-exercises                сохранить черновик → 201, с эталонами
 *   GET    /api/scenario-exercises/:id            для прохождения — без эталонов
 *   GET    /api/scenario-exercises/:id/manage     с эталонами/переводами чанков
 *   DELETE /api/scenario-exercises/:id            удалить сценарий и попытки
 *   POST   /api/scenario-exercises/:id/attempt    проверка (точная + LLM) → 201, идемпотентна по attemptId
 */
@Controller('scenario-exercises')
@UseGuards(JwtAuthGuard)
export class ScenarioExercisesController {
  constructor(private readonly scenarios: ScenarioExercisesService) {}

  /** Собрать черновик сценария моделью. Черновик **не сохраняется**. */
  @Post('propose')
  @HttpCode(200)
  propose(@Body() dto: ProposeScenarioDto) {
    return this.scenarios.propose(dto);
  }

  /** Список сценариев: этапы, размер и статистика попыток. */
  @Get()
  list() {
    return this.scenarios.list();
  }

  /** Сохранить черновик сценария (строгая валидация контракта). */
  @Post()
  create(@Body() dto: CreateScenarioExerciseDto) {
    return this.scenarios.create(dto);
  }

  /** Для просмотра/правки: эталоны и переводы чанков на месте. */
  @Get(':id/manage')
  manage(@Param('id', ParseIntPipe) id: number) {
    return this.scenarios.manage(id);
  }

  /** Для прохождения: пункты **без** `answers` и переводов чанков. */
  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.scenarios.view(id);
  }

  /** Удаление сценария вместе с его попытками. */
  @Delete(':id')
  @HttpCode(200)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.scenarios.remove(id);
  }

  /** Проверка попытки: точная нормализация + семантическая LLM для несовпавших чанков. */
  @Post(':id/attempt')
  attempt(@Param('id', ParseIntPipe) id: number, @Body() dto: AttemptScenarioDto) {
    return this.scenarios.attempt(id, dto);
  }
}
