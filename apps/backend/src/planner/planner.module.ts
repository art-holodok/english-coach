import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppOpensModule } from '../app-opens/app-opens.module';
import { LlmModule } from '../llm/llm.module';
import { ProfileModule } from '../profile/profile.module';
import { SettingsModule } from '../settings/settings.module';
import { PlannerActivityTimeEntity } from './entities/activity-time.entity';
import { PlannerController } from './planner.controller';
import { PlannerService } from './planner.service';

/**
 * «План» (этапы 8.1 + 8.2): интенсивность по модулям, время действий, цель,
 * анкета «зачем вы учите язык» и предложение плана моделью.
 *
 * Зависимости — только чтение чужих данных, обратных связей нет:
 *  - `SettingsModule` — секция `planner` в `settings` (`dailyIntensity`, `mix`,
 *    `plan`), а также `settings.llm.brain` — модель для предложения;
 *  - `AppOpensModule` — счётчик открытий (D25) для отдельной строки итогов;
 *  - `ProfileModule` — уровень, цели-строки и частые ошибки для промпта
 *    предложения (пишет их только профиль, здесь — только чтение);
 *  - `LlmModule` — единственный путь к модели (`LlmService.json`, D27).
 *
 * Таблицы модулей (`reviews`, `exercise_attempts`, `textbook_attempts`,
 * `drill_attempts`, `essays`, `session_messages`, `reading_events`) читаются
 * агрегатами напрямую: своих
 * сущностей у них не дублируем (иначе в `ENTITIES` появились бы вторые
 * описания тех же таблиц).
 * Своя сущность одна — `planner_activity_time` (время, которое измеряет клиент).
 * Анкета и предложение живут в `settings.planner.plan` — новых таблиц нет.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([PlannerActivityTimeEntity]),
    SettingsModule,
    AppOpensModule,
    ProfileModule,
    LlmModule,
  ],
  controllers: [PlannerController],
  providers: [PlannerService],
  exports: [PlannerService],
})
export class PlannerModule {}
