import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LlmModule } from '../llm/llm.module';
import { ProfileModule } from '../profile/profile.module';
import { SettingsModule } from '../settings/settings.module';
import { ErrorsModule } from '../errors/errors.module';
import { LexemesModule } from '../lexemes/lexemes.module';
import { ScenarioExercisesModule } from '../scenario-exercises/scenario.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { ChatLexemeExtractionService } from './lexeme-extraction.service';
import { PromptService } from './prompt.service';
import { SessionMessageEntity } from './entities/session-message.entity';
import { SessionEntity } from './entities/session.entity';

/**
 * Занятия с репетитором: сессии, сообщения, промпт и стриминг ответа.
 *
 * Профиль берётся через `ProfileService` (модуль экспортирует его), модель —
 * только через `LlmService`: прямых обращений к провайдеру в коде быть не
 * должно (ключ живёт на сервере, D27). `ErrorsModule` даёт `DistillService`:
 * после ответа репетитора реплика ученика уходит в фоновый разбор ошибок (D29),
 * а `ProgressService` — «темы в фокусе» для промпта (только в режиме «Разбор»).
 * `SettingsModule` — тумблер `chat.coaching` (и модель «мозга» для извлечения
 * лексики).
 *
 * `LexemesModule` даёт `LexemeCandidatesService` — общий разбор лексики для
 * занятия и сочинения: сервису передаётся готовый текст диалога и его
 * предложения, сам он в `lexemes` не пишет (та же логика у `EssaysModule`).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SessionEntity, SessionMessageEntity]),
    LlmModule,
    ProfileModule,
    SettingsModule,
    ErrorsModule,
    LexemesModule,
    // Темы последнего сценария конструктора (10.3) для системного промпта.
    ScenarioExercisesModule,
  ],
  controllers: [ChatController],
  providers: [ChatService, PromptService, ChatLexemeExtractionService],
  exports: [ChatService, PromptService],
})
export class ChatModule {}
