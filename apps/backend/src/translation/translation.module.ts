import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LlmModule } from '../llm/llm.module';
import { SettingsModule } from '../settings/settings.module';
import { TranslationEntity } from './entities/translation.entity';
import { TranslationController } from './translation.controller';
import { TranslationService } from './translation.service';

/**
 * Перевод предложения и абзаца в читалке (задача
 * `reader_sentence_paragraph_translation`).
 *
 * Решение владельца 2026-12-11: внешние MT-сервисы (DeepL/MyMemory/Google/
 * LibreTranslate) не подключаем — перевод идёт через **свой** LLM-шлюз.
 * Приватность: слово переводит офлайн-словарь, а предложение/абзац уходят
 * провайдеру только по действию владельца и только этим фрагментом (R9).
 *
 * Модуль маленький намеренно: он ничего не знает про книги и пользователя —
 * получает фрагмент текста и вид перевода, а наружу отдаёт готовый текст.
 * Модель — только через `LlmService` (`LlmModule`, журнал `llm_calls` и дневной
 * лимит), выбор модели — через `SettingsService` (`settings.llm.chat`).
 *
 * Кэш (`translations`) живёт здесь же: перевод платный по токенам, поэтому
 * повторный запрос того же текста обязан обходиться без вызова модели.
 */
@Module({
  imports: [TypeOrmModule.forFeature([TranslationEntity]), LlmModule, SettingsModule],
  controllers: [TranslationController],
  providers: [TranslationService],
})
export class TranslationModule {}
