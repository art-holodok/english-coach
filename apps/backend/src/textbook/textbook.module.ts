import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LlmModule } from '../llm/llm.module';
import { SettingsModule } from '../settings/settings.module';
import { TextbookAttemptEntity } from './entities/textbook-attempt.entity';
import { TextbookExerciseEntity } from './entities/textbook-exercise.entity';
import { TextbookController } from './textbook.controller';
import { TextbookService } from './textbook.service';

/**
 * Учебниковые упражнения (Мёрфи, D32, этап 10.2): библиотека упражнений,
 * разбор вставленного текста моделью, CRUD и попытки с проверкой на сервере.
 *
 * Зависимости и почему именно они:
 *  - `textbook_exercises` — сами упражнения (JSON пунктов и банка слов);
 *  - `textbook_attempts` — попытки (идемпотентность по `attempt_id`, агрегаты
 *    для списка и вклад в «План»);
 *  - `LlmModule` — единственный путь к модели (`LlmService.json`, D27):
 *    разбор текста идёт на `settings.llm.brain` с purpose `textbook_parse`;
 *  - `SettingsModule` — выбор модели (`settings.llm.brain`).
 *
 * Обратных зависимостей нет: «План» читает `textbook_attempts` напрямую
 * SQL-агрегатом (`planner/planner.service.ts`), как и остальные таблицы
 * модулей, без импорта этого модуля.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([TextbookExerciseEntity, TextbookAttemptEntity]),
    LlmModule,
    SettingsModule,
  ],
  controllers: [TextbookController],
  providers: [TextbookService],
  exports: [TextbookService],
})
export class TextbookModule {}
