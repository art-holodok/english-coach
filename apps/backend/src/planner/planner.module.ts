import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppOpensModule } from '../app-opens/app-opens.module';
import { SettingsModule } from '../settings/settings.module';
import { PlannerActivityTimeEntity } from './entities/activity-time.entity';
import { PlannerController } from './planner.controller';
import { PlannerService } from './planner.service';

/**
 * «План» (этап 8.1): интенсивность по модулям, время действий, цель и streak.
 *
 * Зависимости — только чтение чужих данных, обратных связей нет:
 *  - `SettingsModule` — секция `planner` в `settings` (`dailyIntensity`, `mix`);
 *  - `AppOpensModule` — счётчик открытий (D25) для отдельной строки итогов.
 *
 * Таблицы модулей (`reviews`, `exercise_attempts`, `drill_attempts`, `essays`,
 * `session_messages`) читаются агрегатами напрямую: своих сущностей у них не
 * дублируем (иначе в `ENTITIES` появились бы вторые описания тех же таблиц).
 * Своя сущность одна — `planner_activity_time` (время, которое измеряет клиент).
 */
@Module({
  imports: [TypeOrmModule.forFeature([PlannerActivityTimeEntity]), SettingsModule, AppOpensModule],
  controllers: [PlannerController],
  providers: [PlannerService],
  exports: [PlannerService],
})
export class PlannerModule {}
