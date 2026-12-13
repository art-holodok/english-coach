import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EssayEntity } from '../essays/entities/essay.entity';
import { LlmModule } from '../llm/llm.module';
import { LearnerProfileEntity } from '../profile/entities/learner-profile.entity';
import { ProfileModule } from '../profile/profile.module';
import { SettingsModule } from '../settings/settings.module';
import { DistillJobEntity } from './entities/distill-job.entity';
import { DrillAttemptEntity } from './entities/drill-attempt.entity';
import { ErrorEventEntity } from './entities/error-event.entity';
import { ErrorTopicEntity } from './entities/error-topic.entity';
import { ProgressSnapshotEntity } from './entities/progress-snapshot.entity';
import { DistillService } from './distill.service';
import { DrillsController } from './drills.controller';
import { DrillsService } from './drills.service';
import { ErrorTopicsService } from './error-topics.service';
import { LevelService } from './level.service';
import { ProgressController } from './progress.controller';
import { ProgressService } from './progress.service';

/**
 * Ошибки и прогресс (D29): справочник тем, журнал событий, фоновая дистилляция,
 * вычисляемый уровень и витрина прогресса.
 *
 * Модель — только через `LlmService` (`LlmModule`), профиль — через
 * `ProfileService` (`ProfileModule`). Обратных зависимостей нет: чат и карточки
 * импортируют этот модуль, чтобы поставить задачу разбора, а этот модуль о них
 * ничего не знает (очередь живёт в `distill_jobs`).
 *
 * `DistillService` экспортируется: хук после ответа ассистента (`ChatService`) и
 * после продуктивной оценки (`CardsService`) зовёт `void enqueue(...)` — никогда
 * не `await` в HTTP-хендлере.
 * `ProgressService` тоже экспортируется: чат берёт «темы в фокусе» для промпта
 * (D29), а карточка «Отработать 5 минут» на «Сегодня» — `DrillsService.today`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ErrorTopicEntity,
      ErrorEventEntity,
      ProgressSnapshotEntity,
      DistillJobEntity,
      DrillAttemptEntity,
      // Сочинение — источник разбора: статус и отзыв дистилляция пишет прямо в
      // `essays` (кэш для списка), поэтому сущность нужна здесь.
      EssayEntity,
      // Уровень пишет `LevelService` — читает профиль через `ProfileService`,
      // а сигналы и историю обновляет точечно, не перезаписывая остальные поля.
      LearnerProfileEntity,
    ]),
    LlmModule,
    ProfileModule,
    // Настройки: тумблер «Разбор» в чате и отметки отработок (`drills.last`).
    SettingsModule,
  ],
  controllers: [ProgressController, DrillsController],
  providers: [ErrorTopicsService, DistillService, LevelService, ProgressService, DrillsService],
  exports: [DistillService, ErrorTopicsService, LevelService, ProgressService],
})
export class ErrorsModule {}
