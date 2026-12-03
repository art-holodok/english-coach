import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ProfileService } from './profile.service';
import { UpdateProfileDto } from './dto/update-profile.dto';

/**
 * Профиль ученика. Префикс `profile` → итоговый путь `/api/profile`.
 *
 * Все ручки под JWT: профиль — личные данные владельца (уровень, цели, частые
 * ошибки, методика) и уходит в системный промпт репетитора, поэтому анонимно
 * не читается и не правится.
 *
 *   GET   /api/profile  → профиль (если строки нет — создаётся пустая)
 *   PATCH /api/profile  → частичная правка перечисленных полей, ответ — профиль
 *
 * Отдельной страницы у профиля нет: панель «Настройки профиля» живёт на экране
 * занятий (`/chat`, `ChatProfilePanel`).
 */
@Controller('profile')
@UseGuards(JwtAuthGuard)
export class ProfileController {
  constructor(private readonly profileService: ProfileService) {}

  @Get()
  get() {
    return this.profileService.get();
  }

  @Patch()
  update(@Body() dto: UpdateProfileDto) {
    return this.profileService.update(dto);
  }
}
