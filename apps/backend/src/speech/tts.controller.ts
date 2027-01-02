import { Body, Controller, HttpCode, HttpStatus, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TtsService } from './tts.service';
import { SynthesizeSpeechDto } from './dto/synthesize.dto';

/**
 * Озвучка ответов репетитора (задача 12.2, D24).
 *
 *   POST /api/speech/tts   { text, speed? } → 200 audio/wav
 *        заголовок X-TTS-Cache: hit|miss (для тестов/отладки)
 *
 * Под JWT: синтез занимает CPU сервера. Ошибки `{ code, message }`: 400
 * пустой/длинный текст или неверная скорость, 503 `TTS_ENABLED=false`/нет
 * модели, 502 падение или таймаут Piper.
 */
@Controller('speech')
@UseGuards(JwtAuthGuard)
export class TtsController {
  constructor(private readonly ttsService: TtsService) {}

  @Post('tts')
  @HttpCode(HttpStatus.OK)
  async synthesize(
    @Body() dto: SynthesizeSpeechDto,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.ttsService.synthesize({
      text: dto?.text,
      speed: dto?.speed,
    });
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', String(result.buffer.length));
    res.setHeader('X-TTS-Cache', result.cache);
    res.status(HttpStatus.OK).send(result.buffer);
  }
}
