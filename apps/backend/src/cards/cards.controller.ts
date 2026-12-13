import { Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CardsService } from './cards.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { GradeProductionDto } from './dto/grade-production.dto';

/**
 * Повторение: очередь карточек и оценки. Все ручки под JWT (это личные данные:
 * что владелец учит и как часто ошибается).
 *
 *   GET  /api/cards/queue        → `{ due, newTotal, newRemaining, done,
 *                                     productionPerDay, productionRemaining, cards }`
 *   POST /api/reviews            → обновлённое состояние карточки + счётчики дня
 *   POST /api/reviews/production → предложение модели по смыслу (в FSRS не пишет)
 *
 * Оценка живёт рядом с карточками, а не отдельным «модулем повторений»: она
 * относится к карточке и меняет только её состояние. Отдельного контроллера под
 * `reviews` нет намеренно — один предмет, одна ручка.
 *
 * Ответ `POST` — 201 на новую оценку и 200 на повторную в окне идемпотентности
 * (`duplicate: true`), как у `POST /api/lexemes`.
 *
 * `POST reviews/production` — продуктивное повторение по D26: ручка только
 * **предлагает** оценку (`suggestedRating`) вместе с близостью, обратной связью и
 * найденными ошибками, а FSRS двигает следующая — `POST /api/reviews` с
 * `mode = 'production'` и итоговой оценкой владельца. Лимит модели —
 * `settings.cards.productionPerDay`; при исчерпании — `429 production_limit`,
 * при недоступной модели — `503` с понятным русским текстом.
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

  /**
   * Оценка смысла («дай определение слова своими словами») — только предложение.
   *
   * `200` с предложением модели; `503` — модель недоступна (карточка и очередь
   * целы); `429 production_limit` — дневной лимит исчерпан; `404 card_not_found` —
   * нет карточки или слово удалено.
   */
  @Post('reviews/production')
  @HttpCode(200)
  gradeProduction(@Body() dto: GradeProductionDto) {
    return this.cardsService.gradeProduction(dto);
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
