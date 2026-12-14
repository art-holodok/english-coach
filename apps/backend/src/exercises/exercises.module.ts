import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CardEntity } from '../cards/entities/card.entity';
import { LexemeEntity } from '../lexemes/entities/lexeme.entity';
import { ExerciseAttemptEntity } from './entities/exercise-attempt.entity';
import { ExerciseRecipeEntity } from './entities/exercise-recipe.entity';
import { ExercisesController } from './exercises.controller';
import { ExercisesService } from './exercises.service';

/**
 * Упражнения на чанках (D22, этап 7): рецепты-данные + дневной набор + попытка.
 *
 * Зависимости и почему именно они:
 *  - `exercise_recipes` — рецепты (сид `upsert`-ом при старте, `onModuleInit`);
 *  - `exercise_attempts` — история ответов построчно (идемпотентность по
 *    `(attempt_id, item_id)`);
 *  - `lexemes` — текущая лексика владельца (материал заданий и дистракторы);
 *  - `cards` — только на чтение: по `state` (`learning`/`review`) набор отдаёт
 *    приоритет словам, которые уже в работе, а не свежим `new`.
 *
 * Модель не зовётся: упражнения v1 детерминированные (D22), поэтому ни
 * `LlmModule`, ни `ProfileModule` здесь не нужны. Обратных зависимостей нет:
 * модуль самодостаточный, другие модули его не импортируют.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ExerciseRecipeEntity,
      ExerciseAttemptEntity,
      LexemeEntity,
      CardEntity,
    ]),
  ],
  controllers: [ExercisesController],
  providers: [ExercisesService],
  exports: [ExercisesService],
})
export class ExercisesModule {}
