import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingEntity } from './entities/setting.entity';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

/**
 * Пользовательские настройки (`settings`). Экспортирует сервис: его читают
 * карточки (дневной лимит новых), занятия (`chat.coaching` и модель общения
 * `llm.chat`), дистилляция ошибок («мозг» `llm.brain`) и отработки.
 */
@Module({
  imports: [TypeOrmModule.forFeature([SettingEntity])],
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
