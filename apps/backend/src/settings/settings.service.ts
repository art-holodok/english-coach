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

/**
 * Настройки занятий с репетитором.
 *
 * `coaching` — «Разбор» (`true`, по умолчанию) или «Свободный разговор»
 * (`false`). Во втором режиме в системный промпт **не попадают** ни «темы в
 * фокусе», ни правила мягкой коррекции (D29): ученик хочет поговорить, а не
 * получать замечания. Значение общее для всех устройств — оно в БД, а не в
 * браузере, поэтому переживает перезагрузку и смену телефона.
 */
export interface ChatSettings {
  coaching: boolean;
}

/**
 * Служебные отметки мини-отработок (D29).
 *
 * `last` — `{ код темы: 'YYYY-MM-DD' }`: когда тему отрабатывали в последний раз
 * (дата по Москве, как на экранах). По ней карточка «Отработать 5 минут» на
 * «Сегодня» исчезает до завтра и не превращается в ежедневное напоминание.
 * Правит её только сервер (`POST /api/drills/attempt`), не клиент.
 */
export interface DrillSettings {
  last: Record<string, string>;
}

/** Все настройки приложения. */
export interface AppSettings {
  cards: CardsSettings;
  chat: ChatSettings;
  drills: DrillSettings;
}

/** Границы дневного лимита новых карточек. */
export const NEW_PER_DAY_MIN = 1;
export const NEW_PER_DAY_MAX = 200;

/** Значения по умолчанию: 10 новых карточек в день, разбор в чате включён. */
export const DEFAULT_SETTINGS: AppSettings = {
  cards: { newPerDay: 10 },
  chat: { coaching: true },
  drills: { last: {} },
};

/** Часовой пояс «сегодня» — тот же, что на экранах (`utils/datetime.ts`). */
const TIME_ZONE = 'Europe/Moscow';

/** Сегодняшняя дата `YYYY-MM-DD` по Москве — сравнивать «отрабатывали сегодня?». */
export function todayDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);
}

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

  /** Настройки занятий (режим «Разбор» / «Свободный разговор»). */
  async getChat(): Promise<ChatSettings> {
    const settings = await this.get();
    return settings.chat;
  }

  /** Служебные отметки отработок: `{ код темы: 'YYYY-MM-DD' }`. */
  async getDrills(): Promise<DrillSettings> {
    const settings = await this.get();
    return settings.drills;
  }

  /**
   * Отметить, что тему отработали (дата по Москве).
   *
   * Зовёт только сервер после успешной/неуспешной попытки: карточка «Отработать
   * 5 минут» на «Сегодня» исчезает до завтра. Отметки старых дней остаются — по
   * ним видно, когда тема отрабатывалась в последний раз.
   */
  async markDrillDone(topic: string, date = todayDate()): Promise<DrillSettings> {
    const rows = await this.settingsRepo.find();
    const current = this.fromRows(rows);
    const last = { ...current.drills.last, [topic]: date };

    await this.writeSection('drills', { last }, rows.find((row) => row.key === 'drills'));
    return { last };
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
      // `drills` клиентом не правится (это отметки сервера) — сохраняем как было.
      chat: { ...current.chat, ...this.pickChat(dto) },
      drills: current.drills,
    };

    if (dto.cards) {
      await this.writeSection('cards', next.cards, rows.find((row) => row.key === 'cards'));
    }
    if (dto.chat) {
      await this.writeSection('chat', next.chat, rows.find((row) => row.key === 'chat'));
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

  /** Только присланные поля раздела `chat` (без `undefined`). */
  private pickChat(dto: UpdateSettingsDto): Partial<ChatSettings> {
    const patch: Partial<ChatSettings> = {};
    if (dto.chat?.coaching !== undefined) patch.coaching = dto.chat.coaching;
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
      chat: {
        coaching: this.readCoaching(byKey.get('chat')),
      },
      drills: {
        last: this.readDrillLast(byKey.get('drills')),
      },
    };
  }

  /** `chat.coaching` из строки настроек: только явный `false` выключает разбор. */
  private readCoaching(row: SettingEntity | undefined): boolean {
    if (!row) return DEFAULT_SETTINGS.chat.coaching;

    const parsed = this.parseSection(row, 'chat');
    if (parsed === undefined) return DEFAULT_SETTINGS.chat.coaching;

    const value = (parsed as Partial<ChatSettings> | null)?.coaching;
    return typeof value === 'boolean' ? value : DEFAULT_SETTINGS.chat.coaching;
  }

  /** `drills.last` из строки настроек: только пары «код темы → `YYYY-MM-DD`». */
  private readDrillLast(row: SettingEntity | undefined): Record<string, string> {
    if (!row) return {};

    const parsed = this.parseSection(row, 'drills');
    if (parsed === undefined) return {};

    const raw = (parsed as Partial<DrillSettings> | null)?.last;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

    const last: Record<string, string> = {};
    for (const [topic, date] of Object.entries(raw)) {
      const code = String(topic ?? '').trim();
      const value = String(date ?? '').trim();
      if (code && /^\d{4}-\d{2}-\d{2}$/.test(value)) last[code] = value;
    }
    return last;
  }

  /** Раздел настроек из JSON; `undefined` — не JSON (в лог `warn`, вызывающий берёт дефолт). */
  private parseSection(row: SettingEntity, key: string): unknown {
    try {
      return JSON.parse(row.valueJson);
    } catch {
      this.logger.warn(`Настройка ${key} содержит не JSON — беру значение по умолчанию`);
      return undefined;
    }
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
