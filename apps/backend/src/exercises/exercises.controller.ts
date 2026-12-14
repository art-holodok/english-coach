import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AttemptExerciseDto } from './dto/exercise.dto';
import { ExercisesService } from './exercises.service';

/**
 * Упражнения на чанках (D22, этап 7). Префикс `exercises` → `/api/exercises/...`.
 *
 * Все ручки под JWT: задания собираются из личной лексики владельца, а попытка
 * пишет историю ответов — это его данные, не общие.
 *
 *   GET  /api/exercises/daily    до 10 заданий на сегодня (без правильных ответов)
 *   POST /api/exercises/attempt  проверка ответов + запись попытки
 *
 * Почему `GET` не отдаёт эталон: проверка — на сервере, иначе упражнение
 * превращается в переписывание готового ответа. Правильный вариант приходит в
 * ответе попытки — уже после того, как ученик ответил.
 *
 * Ручка одна на все типы упражнений: что именно показать, решает **рецепт** из
 * `exercise_recipes` (`steps_json` + рендерер из набора примитивов). Новый тип
 * упражнения = строка в `recipes.seed.ts`; контроллер и сервис не меняются.
 */
@Controller('exercises')
@UseGuards(JwtAuthGuard)
export class ExercisesController {
  constructor(private readonly exercises: ExercisesService) {}

  /**
   * Дневной набор: `{ date, reason?, items }`. Лексики нет — `items: []` и
   * `reason: 'no_lexemes'` (это не ошибка: словарь пуст, а не сервер сломан).
   */
  @Get('daily')
  daily() {
    return this.exercises.daily();
  }

  /**
   * Проверка попытки. Идемпотентна по `attemptId`: повторная отправка того же
   * результата возвращает записанный разбор и не плодит строки в
   * `exercise_attempts`.
   */
  @Post('attempt')
  attempt(@Body() dto: AttemptExerciseDto) {
    return this.exercises.attempt(dto);
  }
}
