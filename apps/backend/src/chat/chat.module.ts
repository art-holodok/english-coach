import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LlmModule } from '../llm/llm.module';
import { LexemeEntity } from '../lexemes/entities/lexeme.entity';
import { ProfileModule } from '../profile/profile.module';
import { SettingsModule } from '../settings/settings.module';
import { ErrorsModule } from '../errors/errors.module';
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
 * `LexemeEntity` — только на чтение и только для отметок «уже есть»/«было
 * удалено» в предпросмотре лексики: извлечение **ничего не пишет** в словарь,
 * поэтому сервис лексем здесь не нужен (та же логика, что у `CardsModule`).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SessionEntity, SessionMessageEntity, LexemeEntity]),
    LlmModule,
    ProfileModule,
    SettingsModule,
    ErrorsModule,
  ],
  controllers: [ChatController],
  providers: [ChatService, PromptService, ChatLexemeExtractionService],
  exports: [ChatService, PromptService],
})
export class ChatModule {}
