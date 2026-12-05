import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThemeProfileEntity } from './entities/theme-profile.entity';
import { ThemeProfilesController } from './theme-profiles.controller';
import { ThemeProfilesService } from './theme-profiles.service';

/**
 * Профили вида (кастомизация темы, D30).
 *
 * До 3 профилей на пользователя; активный профиль выбирается на устройстве
 * (cookie), поэтому сервер отдаёт только список и CRUD. Экспортирует сервис:
 * его прочитает фронтенд-проход (`useThemeProfile`), когда настройки понадобятся
 * другим модулям для SSR-классов на `<html>`.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ThemeProfileEntity])],
  controllers: [ThemeProfilesController],
  providers: [ThemeProfilesService],
  exports: [ThemeProfilesService],
})
export class ThemeProfilesModule {}
