import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ErrorsModule } from '../errors/errors.module';
import { LexemesModule } from '../lexemes/lexemes.module';
import { LlmModule } from '../llm/llm.module';
import { ProfileModule } from '../profile/profile.module';
import { SettingsModule } from '../settings/settings.module';
import { ScenarioAttemptEntity } from './entities/scenario-attempt.entity';
import { ScenarioExerciseEntity } from './entities/scenario-exercise.entity';
import { ScenarioExercisesController } from './scenario.controller';
import { ScenarioExercisesService } from './scenario.service';

/**
 * Конструктор сценария упражнения (D32, этап 10.3).
 *
 * Зависимости:
 *  - `scenario_exercises` / `scenario_attempts` — сценарий (`stages_json`:
 *    этапы + общие пункты) и попытки (идемпотентность по `attempt_id`);
 *  - `LlmModule` — единственный путь к модели (D27): `scenario_build` (сборка
 *    черновика) и `chunk_grade` (семантическая проверка несовпавших чанков);
 *  - `SettingsModule` — выбор модели (`settings.llm.brain`);
 *  - `ProfileModule` — уровень ученика для промпта сборки;
 *  - `LexemesModule` — отмеченные незнакомые чанки → словарь (`LexemesService`,
 *    карточки создаются автоматически, D20);
 *  - `ErrorsModule` — неверные ответы `chunk_gap` → `error_events` через
 *    `DistillService.recordErrors` и справочник тем (`ErrorTopicsService`).
 *
 * `ScenarioExercisesService` экспортируется: `ChatModule` берёт из него темы
 * последнего сценария для промпта репетитора. Обратной зависимости нет.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ScenarioExerciseEntity, ScenarioAttemptEntity]),
    LlmModule,
    SettingsModule,
    ProfileModule,
    LexemesModule,
    ErrorsModule,
  ],
  controllers: [ScenarioExercisesController],
  providers: [ScenarioExercisesService],
  exports: [ScenarioExercisesService],
})
export class ScenarioExercisesModule {}
