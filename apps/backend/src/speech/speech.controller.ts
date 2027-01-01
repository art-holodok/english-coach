import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MAX_SPEECH_BYTES } from './speech.config';
import { SpeechService, type SpeechTranscriptionResponse } from './speech.service';
import { TranscribeSpeechDto } from './dto/transcribe.dto';

/**
 * Голосовой ввод: распознавание аудио через Groq STT.
 *
 *   POST /api/speech/transcriptions   multipart `file` (+ опционально `language`)
 *        → 200 { text: string }
 *
 * Под JWT: аудио уходит внешнему провайдеру и тратит общую квоту Groq —
 * анонимно это невозможно. Лимит 25 МБ стоит и у multer (обрывает чтение
 * тела запроса), и в сервисе (страховка + русский текст ошибки).
 *
 * Ошибки `{ code, message }`: 400 пустой/не аудио, 413 > 25 МБ, 503 нет
 * `GROQ_API_KEY`, 429 лимит Groq, 502/504 ошибка/таймаут Groq.
 */
@Controller('speech')
@UseGuards(JwtAuthGuard)
export class SpeechController {
  constructor(private readonly speechService: SpeechService) {}

  @Post('transcriptions')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SPEECH_BYTES } }))
  transcribe(
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: TranscribeSpeechDto,
  ): Promise<SpeechTranscriptionResponse> {
    return this.speechService.transcribe(file, dto?.language);
  }
}
