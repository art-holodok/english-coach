import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateThemeProfileDto } from './dto/create-theme-profile.dto';
import { UpdateThemeProfileDto } from './dto/update-theme-profile.dto';
import { ThemeProfilesService } from './theme-profiles.service';

/**
 * Профили вида (кастомизация темы). Префикс `theme-profiles` → `/api/theme-profiles/...`.
 *
 * Все ручки под JWT: профили — данные владельца, и они привязаны к пользователю
 * (`user_id`). Чужой профиль отвечает `404`, как несуществующий: не подтверждаем
 * существование чужих записей.
 *
 *   GET    /api/theme-profiles       → `{ items: [{ id, name, settings, createdAt, updatedAt }], limit: 3 }`
 *   POST   /api/theme-profiles       `{ name, settings }` → `201` + профиль; 4-й → `409 PROFILE_LIMIT`
 *   PATCH  /api/theme-profiles/:id   `{ name?, settings? }` → обновлённый профиль
 *   DELETE /api/theme-profiles/:id   → `204`
 *
 * Активный профиль на сервере **не** хранится: он выбирается на каждом
 * устройстве отдельно (cookie `theme_profile` на клиенте). Поэтому здесь нет
 * «сделать активным» — только CRUD профилей.
 *
 * Настройки (`settings`) в ответе всегда полный корректный объект: неизвестный
 * набор/шрифт/режим, отсутствующие поля и битый JSON заменяются дефолтом
 * (белый список — `theme-tune.ts`), а не превращаются в ошибку.
 */
@Controller('theme-profiles')
@UseGuards(JwtAuthGuard)
export class ThemeProfilesController {
  constructor(private readonly themeProfilesService: ThemeProfilesService) {}

  /** Список профилей пользователя (по `id ASC`) + лимит. */
  @Get()
  list(@Req() req: ExpressRequest) {
    return this.themeProfilesService.list(req.user?.['id']);
  }

  /** Создать профиль. 4-й — `409 { code: 'PROFILE_LIMIT', message }`. */
  @Post()
  create(@Req() req: ExpressRequest, @Body() dto: CreateThemeProfileDto) {
    return this.themeProfilesService.create(req.user?.['id'], dto);
  }

  /** Переименовать и/или сохранить настройки вида. Чужой id → `404`. */
  @Patch(':id')
  update(
    @Req() req: ExpressRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateThemeProfileDto,
  ) {
    return this.themeProfilesService.update(req.user?.['id'], id, dto);
  }

  /** Удалить профиль. Чужой id → `404`. Загруженное фото не удаляем. */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() req: ExpressRequest, @Param('id', ParseIntPipe) id: number) {
    await this.themeProfilesService.remove(req.user?.['id'], id);
  }
}
