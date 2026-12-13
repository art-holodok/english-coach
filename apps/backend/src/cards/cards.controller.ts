import { Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CardsService } from './cards.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { GradeProductionDto } from './dto/grade-production.dto';
import { parseReviewBatch } from './dto/review-batch.dto';

/**
 * Повторение: очередь карточек и оценки. Все ручки под JWT (это личные данные:
 * что владелец учит и как часто ошибается).
 *
 *   GET  /api/cards/queue        → `{ due, newTotal, newRemaining, done,
 *                                     productionPerDay, productionRemaining, cards }`
 *   GET  /api/cards/snapshot     → снимок для офлайна: `{ generatedAt, newPerDay, cards }`
 *   POST /api/reviews            → обновлённое состояние карточки + счётчики дня
 *   POST /api/reviews/batch      → пачка офлайн-оценок: `{ applied, skipped }`
 *   POST /api/reviews/production → предложение модели по смыслу (в FSRS не пишет)
 *
 * Офлайн-пара (D23) — `snapshot` + `reviews/batch`: браузер кладёт снимок в
 * IndexedDB, копит оценки в outbox и доливает их пачкой, когда появилась сеть.
 * Снимок отдаётся только для узнавания (продукция требует оценщика-модель,
 * D26), а пачка идемпотентна по `clientEventId`: повторная отправка того же
 * события даёт `skipped: 'duplicate'`, а не вторую запись и не ошибку.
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
   * Снимок due-карточек для офлайн-повторения (D23) — компактный и только для
   * узнавания: `{ generatedAt, newPerDay, cards: [{ id, direction, front, back, choices? }] }`.
   *
   * Строится из той же выборки, что очередь, только без `srsJson`, `state` и
   * сроков FSRS: пересчитывать сроки офлайн нечем и не нужно — это сделает
   * сервер, когда оценка доедет (`POST /api/reviews` или `/api/reviews/batch`).
   */
  @Get('cards/snapshot')
  snapshot() {
    return this.cardsService.snapshot();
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

  /**
   * Пачка офлайн-оценок из outbox (D23) — до `REVIEW_BATCH_LIMIT` событий.
   *
   * Тело — массив событий (`[{ clientEventId, cardId, rating, mode?, answeredAt? }]`)
   * или та же пачка в обёртке `{ events: [...] }`. Всегда `200`: `{ applied, skipped }`,
   * где `skipped` — не ошибка, а нормальные случаи офлайна (событие уже
   * применено, карточки больше нет). Ошибка (400) — только нечитаемое тело или
   * нарушение формата события.
   *
   * Параметр объявлен как `unknown` намеренно: тело — либо массив, либо объект,
   * а глобальный `ValidationPipe` превратил бы массив в пустой DTO. Разбор и
   * валидация — `parseReviewBatch()` (те же декораторы `class-validator`).
   */
  @Post('reviews/batch')
  @HttpCode(200)
  async applyBatch(@Body() body: unknown) {
    const dto = await parseReviewBatch(body);
    return this.cardsService.applyBatch(dto.events);
  }
}
