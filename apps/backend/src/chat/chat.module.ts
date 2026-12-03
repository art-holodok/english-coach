import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LlmModule } from '../llm/llm.module';
import { ProfileModule } from '../profile/profile.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { PromptService } from './prompt.service';
import { SessionMessageEntity } from './entities/session-message.entity';
import { SessionEntity } from './entities/session.entity';

/**
 * Занятия с репетитором: сессии, сообщения, промпт и стриминг ответа.
 *
 * Профиль берётся через `ProfileService` (модуль экспортирует его), модель —
 * только через `LlmService`: прямых обращений к провайдеру в коде быть не
 * должно (ключ живёт на сервере, D27).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SessionEntity, SessionMessageEntity]),
    LlmModule,
    ProfileModule,
  ],
  controllers: [ChatController],
  providers: [ChatService, PromptService],
  exports: [ChatService, PromptService],
})
export class ChatModule {}
