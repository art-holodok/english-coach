import { Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CardsService } from './cards.service';
import { CreateReviewDto } from './dto/create-review.dto';

/**
 * Повторение: очередь карточек и оценки. Все ручки под JWT (это личные данные:
 * что владелец учит и как часто ошибается).
 *
 *   GET  /api/cards/queue  → `{ due, newTotal, newRemaining, done, cards }`
 *   POST /api/reviews      → обновлённое состояние карточки + счётчики дня
 *
 * Оценка живёт рядом с карточками, а не отдельным «модулем повторений»: она
 * относится к карточке и меняет только её состояние. Отдельного контроллера под
 * `reviews` нет намеренно — один предмет, одна ручка.
 *
 * Ответ `POST` — 201 на новую оценку и 200 на повторную в окне идемпотентности
 * (`duplicate: true`), как у `POST /api/lexemes`.
 */
@Controller()
@UseGuards(JwtAuthGuard)
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  /** Очередь повторения на сегодня. */
  @Get('cards/queue')
  queue() {
    return this.cardsService.queue();
  }

  /** Оценка карточки: FSRS, запись в `reviews`, счётчики дня. */
  @Post('reviews')
  @HttpCode(201)
  async createReview(
    @Body() dto: CreateReviewDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const result = await this.cardsService.createReview(dto);
    // Двойной клик по кнопке оценки: вторая запись не создаётся, отвечаем 200.
    response.status(result.duplicate ? 200 : 201);
    return result;
  }
}
