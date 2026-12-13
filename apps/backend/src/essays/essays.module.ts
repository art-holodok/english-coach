import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DistillJobEntity } from '../errors/entities/distill-job.entity';
import { ErrorEventEntity } from '../errors/entities/error-event.entity';
import { ErrorsModule } from '../errors/errors.module';
import { LexemesModule } from '../lexemes/lexemes.module';
import { LlmModule } from '../llm/llm.module';
import { ProfileModule } from '../profile/profile.module';
import { SettingsModule } from '../settings/settings.module';
import { EssaysController } from './essays.controller';
import { EssaysService } from './essays.service';
import { EssayEntity } from './entities/essay.entity';

/**
 * Сочинения (этап 6): тема от репетитора, черновик, разбор, лексика.
 *
 * Зависимости и почему именно они:
 *  - `ErrorsModule` даёт `DistillService` (постановка фонового разбора),
 *    `ProgressService` («темы в фокусе» для темы сочинения) и
 *    `ErrorTopicsService` (подписи тем в разборе);
 *  - `LexemesModule` — `LexemeCandidatesService`: извлечение лексики то же, что
 *    у занятия, отличается только источник (`source: 'essay'`);
 *  - `LlmModule` / `ProfileModule` / `SettingsModule` — тема и лексика ходят в
 *    модель только через `LlmService` (`settings.llm.brain`) с профилем.
 *
 * Обратной зависимости нет: `ErrorsModule` знает только сущность `essays` (пишет
 * статус и отзыв по итогу разбора), а `EssaysModule` в его файлы не импортируется.
 * `DistillJobEntity`/`ErrorEventEntity` — только на чтение (список и разбор).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([EssayEntity, DistillJobEntity, ErrorEventEntity]),
    ErrorsModule,
    LexemesModule,
    LlmModule,
    ProfileModule,
    SettingsModule,
  ],
  controllers: [EssaysController],
  providers: [EssaysService],
  exports: [EssaysService],
})
export class EssaysModule {}
