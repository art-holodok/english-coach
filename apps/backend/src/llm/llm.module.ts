import { Logger, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LlmCallEntity } from './entities/llm-call.entity';
import { LlmController } from './llm.controller';
import { LlmService } from './llm.service';
import { LlmClient } from './llm.client';
import { LLM_CONFIG, loadLlmConfigFromEnv, type LlmConfig } from './llm.config';

/**
 * Модуль шлюза к LLM (OpenRouter через прокси VPN-gateway, D27).
 *
 * Конфиг читается из `process.env` через `useFactory` — `@nestjs/config`
 * в проекте нет (образец: `files/s3.config.ts`). `LlmClient` — обычный класс
 * без Nest-зависимостей: его же запускает CLI `npm run llm:ping`.
 *
 * Экспортирует `LlmService`: чат, перевод абзаца, оценки и извлечение чанков
 * ходят через него, прямых обращений к провайдеру в коде быть не должно.
 */
@Module({
  imports: [TypeOrmModule.forFeature([LlmCallEntity])],
  controllers: [LlmController],
  providers: [
    LlmService,
    {
      provide: LLM_CONFIG,
      useFactory: (): LlmConfig => loadLlmConfigFromEnv(),
    },
    {
      provide: LlmClient,
      useFactory: (config: LlmConfig): LlmClient =>
        new LlmClient(config, new Logger('LlmClient')),
      inject: [LLM_CONFIG],
    },
  ],
  exports: [LlmService],
})
export class LlmModule {}
