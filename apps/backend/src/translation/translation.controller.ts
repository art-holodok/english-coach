import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TranslateDto } from './dto/translate.dto';
import { TranslationService, type TranslationResponse } from './translation.service';

/**
 * Перевод фрагмента книги. Префикс `translate` → итоговый путь `/api/translate`.
 *
 *   POST /api/translate  { kind: 'sentence' | 'paragraph', text }
 *        → { translation, cached, model }
 *
 * Под JWT: перевод тратит дневной лимит токенов LLM-шлюза и отправляет фрагмент
 * текста провайдеру — анонимно это невозможно. Ответ `200`, а не `201`: строка
 * кэша — не «созданный ресурс» клиента, и на попадании в кэш ничего не создаётся.
 *
 * Ошибки — `{ code, message, details? }`: `400` на пустой/длинный текст и
 * неизвестный `kind`, `429` при исчерпанном дневном лимите, `503` — модель
 * недоступна, `502` — модель вернула пустой ответ.
 */
@Controller('translate')
@UseGuards(JwtAuthGuard)
export class TranslationController {
  constructor(private readonly translationService: TranslationService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  translate(@Body() dto: TranslateDto): Promise<TranslationResponse> {
    return this.translationService.translate(dto);
  }
}
