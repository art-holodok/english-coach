import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ThemeProfileEntity } from './entities/theme-profile.entity';
import { CreateThemeProfileDto } from './dto/create-theme-profile.dto';
import { UpdateThemeProfileDto } from './dto/update-theme-profile.dto';
import {
  DEFAULT_TUNE,
  ThemeTune,
  normalizeThemeTune,
  parseThemeTune,
} from './theme-tune';

/**
 * Сколько профилей вида может быть у пользователя (решение владельца
 * 2026-12-05: «Сделай пока ограничение в 3 профиля»).
 *
 * Считает **сервер**, а не интерфейс: UI только показывает «Достигнут лимит
 * 3 профиля», а `POST` четвёртого отвечает `409 PROFILE_LIMIT`. Иначе лимит
 * обходится вторым устройством или прямым запросом.
 */
export const THEME_PROFILE_LIMIT = 3;

/** Профиль в ответе API: `settings` — уже разобранный и нормализованный объект. */
export interface ThemeProfileDto {
  id: number;
  name: string;
  settings: ThemeTune;
  createdAt: Date;
  updatedAt: Date;
}

/** Список профилей + лимит: клиенту не нужно знать константу, он читает её отсюда. */
export interface ThemeProfileListDto {
  items: ThemeProfileDto[];
  limit: number;
}

/**
 * Профили вида пользователя (`theme_profiles`).
 *
 * Все методы принимают `userId` и работают **только** с его записями: чужой
 * профиль неотличим от несуществующего (`404`, не `403` — не подтверждаем, что
 * запись есть). Настройки при чтении и записи проходят через
 * `normalizeThemeTune`: в ответе всегда полный корректный объект, даже если в
 * `settings_json` лежит старая версия, мусор или битый JSON.
 *
 * Лимит 3 проверяется в `create()` — `countByUser` после `trim` имени. Гонки
 * двух одновременных `POST` в SQLite/Postgres теоретически возможны (счёт и
 * вставка — два запроса); у владельца одно устройство и один пользователь,
 * поэтому транзакция здесь не нужна. Если понадобится — обернуть в
 * `dataSource.transaction` с блокировкой строк пользователя.
 */
@Injectable()
export class ThemeProfilesService {
  constructor(
    @InjectRepository(ThemeProfileEntity)
    private readonly profilesRepo: Repository<ThemeProfileEntity>,
  ) {}

  /**
   * Список профилей пользователя.
   *
   * Порядок — по `id ASC` (созданные раньше — выше): он стабилен, список не
   * «прыгает» после сохранения правок, и первый профиль всегда первый.
   */
  async list(userId: number): Promise<ThemeProfileListDto> {
    const rows = await this.profilesRepo.find({
      where: { userId },
      order: { id: 'ASC' },
    });

    return {
      items: rows.map((row) => this.toDto(row)),
      limit: THEME_PROFILE_LIMIT,
    };
  }

  /** Сколько профилей уже есть у пользователя (для тестов и лимита). */
  async countByUser(userId: number): Promise<number> {
    return this.profilesRepo.count({ where: { userId } });
  }

  /**
   * Создать профиль. 4-й → `409 PROFILE_LIMIT`.
   *
   * Имя уже отрезано и проверено DTO (`1..40`), настройки нормализуются поверх
   * `DEFAULT_TUNE`: `POST` с пустыми `settings` создаёт профиль «чистых тем»,
   * а не пустой объект.
   */
  async create(userId: number, dto: CreateThemeProfileDto): Promise<ThemeProfileDto> {
    const name = (dto.name ?? '').trim();

    const count = await this.countByUser(userId);
    if (count >= THEME_PROFILE_LIMIT) {
      throw new ConflictException({
        code: 'PROFILE_LIMIT',
        message: `Достигнут лимит ${THEME_PROFILE_LIMIT} профиля`,
      });
    }

    const settings = normalizeThemeTune(dto.settings, DEFAULT_TUNE);
    const saved = await this.profilesRepo.save(
      this.profilesRepo.create({
        userId,
        name,
        settingsJson: JSON.stringify(settings),
      }),
    );

    return this.toDto(saved);
  }

  /**
   * Обновить профиль: `name?`, `settings?`. Чужой/несуществующий → `404`.
   *
   * Присланные настройки сливаются с текущими (`normalizeThemeTune(raw, current)`),
   * поэтому недостающие поля не сбрасываются в дефолт — панель может сохранить
   * только изменённое.
   */
  async update(
    userId: number,
    id: number,
    dto: UpdateThemeProfileDto,
  ): Promise<ThemeProfileDto> {
    const profile = await this.findOwned(userId, id);

    if (dto.name !== undefined) profile.name = (dto.name ?? '').trim();
    if (dto.settings !== undefined) {
      const current = parseThemeTune(profile.settingsJson);
      profile.settingsJson = JSON.stringify(normalizeThemeTune(dto.settings, current));
    }

    const saved = await this.profilesRepo.save(profile);
    return this.toDto(saved);
  }

  /** Удалить профиль. Чужой/несуществующий → `404`. Файл фото не удаляем. */
  async remove(userId: number, id: number): Promise<void> {
    const profile = await this.findOwned(userId, id);
    await this.profilesRepo.delete(profile.id);
  }

  // ───────────────────────── helpers ─────────────────────────

  /**
   * Профиль этого пользователя или `404`.
   *
   * Один запрос `id + userId`: чужой профиль для нас не существует, поэтому
   * ответ одинаковый — «нет такого».
   */
  private async findOwned(userId: number, id: number): Promise<ThemeProfileEntity> {
    const profile = await this.profilesRepo.findOne({ where: { id, userId } });
    if (!profile) {
      throw new NotFoundException({
        code: 'THEME_PROFILE_NOT_FOUND',
        message: 'Профиля вида нет',
      });
    }
    return profile;
  }

  /** Строка БД → ответ API: `settings_json` разбирается и нормализуется. */
  private toDto(row: ThemeProfileEntity): ThemeProfileDto {
    return {
      id: row.id,
      name: row.name,
      settings: parseThemeTune(row.settingsJson),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
