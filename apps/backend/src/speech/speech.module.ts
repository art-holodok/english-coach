import { Inject, Logger, Module, OnModuleInit } from '@nestjs/common';
import { SpeechController } from './speech.controller';
import { SpeechService } from './speech.service';
import { SpeechClient } from './speech.client';
import {
  SPEECH_CONFIG,
  describeSpeechConfig,
  loadSpeechConfigFromEnv,
  type SpeechConfig,
} from './speech.config';
import { TtsController } from './tts.controller';
import { TtsService } from './tts.service';
import {
  TTS_CONFIG,
  describeTtsConfig,
  loadTtsConfigFromEnv,
  type TtsConfig,
} from './tts.config';

/**
 * Голос (D24): распознавание речи (Groq STT, задача 12.1) и озвучка ответов
 * репетитора локальным Piper (задача 12.2).
 *
 * Конфиги читаются из `process.env` через `useFactory` (как `LlmModule`).
 * Самодостаточный модуль: чат и SSE про голос ничего не знают — озвучка идёт
 * отдельной ручкой `POST /api/speech/tts`.
 */
@Module({
  controllers: [SpeechController, TtsController],
  providers: [
    {
      provide: SPEECH_CONFIG,
      useFactory: (): SpeechConfig => loadSpeechConfigFromEnv(),
    },
    {
      provide: TTS_CONFIG,
      useFactory: (): TtsConfig => loadTtsConfigFromEnv(),
    },
    {
      provide: SpeechClient,
      useFactory: (config: SpeechConfig): SpeechClient => new SpeechClient(config),
      inject: [SPEECH_CONFIG],
    },
    SpeechService,
    TtsService,
  ],
})
export class SpeechModule implements OnModuleInit {
  private readonly logger = new Logger(SpeechModule.name);

  constructor(
    @Inject(SPEECH_CONFIG) private readonly config: SpeechConfig,
    @Inject(TTS_CONFIG) private readonly ttsConfig: TtsConfig,
  ) {}

  onModuleInit(): void {
    this.logger.log(describeSpeechConfig(this.config));
    if (!this.config.apiKey) {
      this.logger.warn('Speech: GROQ_API_KEY пуст — распознавание будет отвечать 503');
    }
    this.logger.log(describeTtsConfig(this.ttsConfig));
    if (!this.ttsConfig.enabled) {
      this.logger.warn('TTS: озвучка выключена или модель не найдена — ручка будет отвечать 503');
    }
  }
}
