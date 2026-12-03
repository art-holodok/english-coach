import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SettingEntity } from './entities/setting.entity';
import { UpdateSettingsDto } from './dto/update-settings.dto';

/** Настройки повторения карточек. */
export interface CardsSettings {
  /** Сколько новых карточек можно взять за календарный день. */
  newPerDay: number;
}

/** Все настройки приложения (сейчас — только карточки). */
export interface AppSettings {
  cards: CardsSettings;
}

/** Границы дневного лимита новых карточек. */
export const NEW_PER_DAY_MIN = 1;
export const NEW_PER_DAY_MAX = 200;

/** Значения по умолчанию: 10 новых карточек в день. */
export const DEFAULT_SETTINGS: AppSettings = {
  cards: { newPerDay: 10 },
};

/**
 * Пользовательские настройки (`settings`).
 *
 * Хранятся как пары «раздел → JSON» (`cards` → `{ newPerDay }`). Чтение всегда
 * возвращает полный корректный объект: неизвестные разделы игнорируются, битое
 * или выходящее за границы значение заменяется дефолтом. Так ручная правка БД
 * не может «сломать» экран повторения — она просто вернёт настройку к норме.
 *
 * Запись принимает только известные ключи (DTO + `whitelist` в ValidationPipe),
 * значения валидируются теми же границами, что и при чтении.
 */
@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    @InjectRepository(SettingEntity)
    private readonly settingsRepo: Repository<SettingEntity>,
  ) {}

  /** Текущие настройки: сохранённые значения поверх дефолтов. */
  async get(): Promise<AppSettings> {
    const rows = await this.settingsRepo.find();
    return this.fromRows(rows);
  }

  /** Настройки карточек (короткий путь для очереди и оценок). */
  async getCards(): Promise<CardsSettings> {
    const settings = await this.get();
    return settings.cards;
  }

  /**
   * Частичное обновление. Присланные ключи проверяются (границы — в DTO) и
   * сохраняются; остальные остаются как были.
   */
  async update(dto: UpdateSettingsDto): Promise<AppSettings> {
    const rows = await this.settingsRepo.find();
    const current = this.fromRows(rows);
    const next: AppSettings = {
      cards: { ...current.cards, ...this.pickCards(dto) },
    };

    if (dto.cards) {
      await this.writeSection('cards', next.cards, rows.find((row) => row.key === 'cards'));
    }

    return next;
  }

  // ───────────────────────── helpers ─────────────────────────

  /** Только присланные поля раздела `cards` (без `undefined`). */
  private pickCards(dto: UpdateSettingsDto): Partial<CardsSettings> {
    const patch: Partial<CardsSettings> = {};
    if (dto.cards?.newPerDay !== undefined) patch.newPerDay = dto.cards.newPerDay;
    return patch;
  }

  /** Сохраняет раздел настроек (вставка или обновление существующей строки). */
  private async writeSection(
    key: string,
    value: unknown,
    existing: SettingEntity | undefined,
  ): Promise<void> {
    const valueJson = JSON.stringify(value);
    if (existing) {
      if (existing.valueJson !== valueJson) {
        await this.settingsRepo.update(existing.id, { valueJson });
      }
      return;
    }
    await this.settingsRepo.save(this.settingsRepo.create({ key, valueJson }));
  }

  /** Собирает полный объект настроек из строк БД, подставляя дефолты. */
  private fromRows(rows: SettingEntity[]): AppSettings {
    const byKey = new Map(rows.map((row) => [row.key, row]));

    return {
      cards: {
        newPerDay: this.readNewPerDay(byKey.get('cards')),
      },
    };
  }

  /** `newPerDay` из строки настроек: целое в границах, иначе дефолт. */
  private readNewPerDay(row: SettingEntity | undefined): number {
    if (!row) return DEFAULT_SETTINGS.cards.newPerDay;

    let parsed: unknown;
    try {
      parsed = JSON.parse(row.valueJson);
    } catch {
      this.logger.warn('Настройка cards содержит не JSON — беру значение по умолчанию');
      return DEFAULT_SETTINGS.cards.newPerDay;
    }

    const value = Number((parsed as Partial<CardsSettings> | null)?.newPerDay);
    if (!Number.isInteger(value) || value < NEW_PER_DAY_MIN || value > NEW_PER_DAY_MAX) {
      return DEFAULT_SETTINGS.cards.newPerDay;
    }
    return value;
  }
}
