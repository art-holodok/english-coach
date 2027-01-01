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

/**
 * Распознавание речи (Groq STT, задача 12.1, D24).
 *
 * Конфиг читается из `process.env` через `useFactory` (как `LlmModule`).
 * Самодостаточный модуль: чат и SSE про голос ничего не знают — на экран
 * приходит только текст, дальше работает обычная отправка реплики.
 */
@Module({
  controllers: [SpeechController],
  providers: [
    {
      provide: SPEECH_CONFIG,
      useFactory: (): SpeechConfig => loadSpeechConfigFromEnv(),
    },
    {
      provide: SpeechClient,
      useFactory: (config: SpeechConfig): SpeechClient => new SpeechClient(config),
      inject: [SPEECH_CONFIG],
    },
    SpeechService,
  ],
})
export class SpeechModule implements OnModuleInit {
  private readonly logger = new Logger(SpeechModule.name);

  constructor(@Inject(SPEECH_CONFIG) private readonly config: SpeechConfig) {}

  onModuleInit(): void {
    this.logger.log(describeSpeechConfig(this.config));
    if (!this.config.apiKey) {
      this.logger.warn('Speech: GROQ_API_KEY пуст — распознавание будет отвечать 503');
    }
  }
}
