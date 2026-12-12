import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LearnerProfileEntity } from './entities/learner-profile.entity';
import {
  PROFILE_ERROR_EXAMPLE_MAX,
  PROFILE_ERROR_KIND_MAX,
  PROFILE_ERRORS_MAX,
  PROFILE_GOALS_MAX,
  PROFILE_GOAL_MAX,
  PROFILE_METHOD_MAX,
  UpdateProfileDto,
} from './dto/update-profile.dto';

/** Одна частая ошибка в профиле. */
export interface ProfileError {
  /** Короткая тема: «артикли», «Present Perfect». */
  kind: string;
  /** Пример фразы с ошибкой; пустая строка — примера нет (тема всё равно хранится). */
  example: string;
  /** Когда заметили в последний раз (ISO, UTC). */
  lastSeen: string;
}

/** Запись истории уровней: меняется только дописыванием. */
export interface LevelHistoryEntry {
  /** Уровень CEFR на момент подтверждения. */
  level: string;
  /** Когда поставлен (ISO, UTC). */
  confirmedAt: string;
  /** Пометка (старые записи, поставленные вручную). */
  note?: string;
  /** Причина смены по сигналам (D29): «3 сигнала «выше» подряд». */
  reason?: string;
}

/** Профиль в ответах API (`GET/PATCH /api/profile`). */
export interface LearnerProfile {
  /** Всегда 1: профиль один. */
  id: number;
  /** Стартовый уровень CEFR или `null`. */
  level: string | null;
  /** История уровней (свежие — в конце). */
  levelHistory: LevelHistoryEntry[];
  /** Цели занятий. */
  goals: string[];
  /** Частые ошибки с примерами. */
  errors: ProfileError[];
  /** Методика: как вести занятие. */
  method: { notes?: string };
  /** Когда профиль правили в последний раз (ISO, UTC). */
  updatedAt: string;
}

/** Сколько записей истории уровней храним: больше не нужно ни промпту, ни экрану. */
const LEVEL_HISTORY_MAX = 50;

/** Единственная строка профиля. */
const SINGLE_PROFILE_ID = 1;

/**
 * Профиль ученика (`learner_profile`).
 *
 * Одна строка на всё приложение: владелец один, а профиль — его контекст, а не
 * сущность с идентичностью (D21). `get()` идемпотентен: если строки нет, она
 * создаётся с пустыми значениями, поэтому экран настроек и промпт работают с
 * первого запуска.
 *
 * `update()` — частичная правка: не присланное поле не меняется. **Уровня здесь
 * нет** (D29): его вычисляет `LevelService` по сигналам с гистерезисом —
 * пользователь уровень не вводит и не подтверждает, а история (`levelHistory`)
 * пополняется только сервисом уровня.
 *
 * Чтение всегда возвращает корректный объект: битый JSON или значение вне
 * границ заменяются пустым/обрезанным, поэтому ручная правка БД не может
 * сломать ни экран, ни промпт репетитора.
 */
@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    @InjectRepository(LearnerProfileEntity)
    private readonly profiles: Repository<LearnerProfileEntity>,
  ) {}

  /** Текущий профиль; при отсутствии строки — создаёт её и возвращает пустой. */
  async get(): Promise<LearnerProfile> {
    const row = await this.ensureRow();
    return this.toProfile(row);
  }

  /** Частичная правка профиля. Возвращает профиль целиком (как `GET`). */
  async update(dto: UpdateProfileDto): Promise<LearnerProfile> {
    // Строка профиля создаётся до правки: `update` не вставляет запись сам.
    await this.ensureRow();
    const patch: Partial<LearnerProfileEntity> = {};

    if (dto.goals !== undefined) {
      patch.goalsJson = JSON.stringify(
        dto.goals
          .map((goal) => String(goal ?? '').trim())
          .filter((goal) => goal.length > 0)
          .slice(0, PROFILE_GOALS_MAX)
          .map((goal) => goal.slice(0, PROFILE_GOAL_MAX)),
      );
    }

    if (dto.errors !== undefined) {
      const now = new Date().toISOString();
      const errors: ProfileError[] = dto.errors
        .slice(0, PROFILE_ERRORS_MAX)
        .map((error) => ({
          kind: String(error.kind ?? '').trim().slice(0, PROFILE_ERROR_KIND_MAX),
          example: String(error.example ?? '').trim().slice(0, PROFILE_ERROR_EXAMPLE_MAX),
          // Новую запись помечаем сегодняшним днём: «когда заметили» — не пустое.
          lastSeen: String(error.lastSeen ?? '').trim() || now,
        }))
        // Обязательна только тема: запись без примера сохраняется (пример —
        // «если вспомнил фразу», а не условие хранения).
        .filter((error) => error.kind.length > 0);
      patch.errorsJson = JSON.stringify(errors);
    }

    if (dto.method !== undefined) {
      patch.methodJson = JSON.stringify({
        notes: String(dto.method?.notes ?? '').trim().slice(0, PROFILE_METHOD_MAX),
      });
    }

    if (Object.keys(patch).length > 0) {
      await this.profiles.update(SINGLE_PROFILE_ID, patch);
    }

    const saved = await this.ensureRow();
    return this.toProfile(saved);
  }

  // ───────────────────────── внутреннее ─────────────────────────

  /** Строка профиля: если её нет — создаёт пустую (идемпотентно). */
  private async ensureRow(): Promise<LearnerProfileEntity> {
    const existing = await this.profiles.findOne({ where: { id: SINGLE_PROFILE_ID } });
    if (existing) return existing;

    try {
      await this.profiles.insert({
        id: SINGLE_PROFILE_ID,
        level: null,
        levelHistoryJson: '[]',
        levelSignalsJson: '[]',
        goalsJson: '[]',
        errorsJson: '[]',
        methodJson: '{}',
      });
    } catch (error: any) {
      // Параллельные запросы (экран + промпт): строку уже создал другой — читаем её.
      this.logger.debug(`Профиль уже создан: ${error?.message ?? error}`);
    }

    const created = await this.profiles.findOne({ where: { id: SINGLE_PROFILE_ID } });
    // Строку создать не удалось (БД недоступна) — отдаём пустой профиль, а не 500:
    // занятие важнее, чем отсутствие контекста у модели.
    return created ?? this.emptyRow();
  }

  /** Строка в памяти для случая «БД не ответила». */
  private emptyRow(): LearnerProfileEntity {
    const row = new LearnerProfileEntity();
    row.id = SINGLE_PROFILE_ID;
    row.level = null;
    row.levelHistoryJson = '[]';
    row.levelSignalsJson = '[]';
    row.goalsJson = '[]';
    row.errorsJson = '[]';
    row.methodJson = '{}';
    row.updatedAt = new Date();
    return row;
  }

  /** Строка БД → профиль API (битые значения заменяются пустыми). */
  private toProfile(row: LearnerProfileEntity): LearnerProfile {
    return {
      id: row.id,
      level: row.level ?? null,
      levelHistory: this.readLevelHistory(row.levelHistoryJson),
      goals: this.readGoals(row.goalsJson),
      errors: this.readErrors(row.errorsJson),
      method: this.readMethod(row.methodJson),
      updatedAt: this.toIso(row.updatedAt),
    };
  }

  private toIso(value: Date | string | null | undefined): string {
    if (!value) return new Date(0).toISOString();
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? new Date(0).toISOString() : value.toISOString();
    }
    const parsed = new Date(String(value).replace(' ', 'T'));
    return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString();
  }

  private parseJson(raw: string | null | undefined): unknown {
    if (!raw) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      this.logger.warn('Профиль: поле содержит не JSON — беру пустое значение');
      return undefined;
    }
  }

  private readLevelHistory(raw: string | null | undefined): LevelHistoryEntry[] {
    const parsed = this.parseJson(raw);
    if (!Array.isArray(parsed)) return [];

    const entries: LevelHistoryEntry[] = [];
    for (const item of parsed.slice(-LEVEL_HISTORY_MAX)) {
      const level = String((item as any)?.level ?? '').trim();
      if (!level) continue;
      const confirmedAt = this.toIso((item as any)?.confirmedAt);
      const note = String((item as any)?.note ?? '').trim();
      const reason = String((item as any)?.reason ?? '').trim();
      if (!note && !reason) {
        entries.push({ level, confirmedAt });
        continue;
      }
      entries.push({
        level,
        confirmedAt,
        ...(note ? { note } : {}),
        ...(reason ? { reason } : {}),
      });
    }
    return entries;
  }

  private readGoals(raw: string | null | undefined): string[] {
    const parsed = this.parseJson(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .map((goal) => String(goal ?? '').trim())
      .filter((goal) => goal.length > 0)
      .slice(0, PROFILE_GOALS_MAX)
      .map((goal) => goal.slice(0, PROFILE_GOAL_MAX));
  }

  private readErrors(raw: string | null | undefined): ProfileError[] {
    const parsed = this.parseJson(raw);
    if (!Array.isArray(parsed)) return [];

    const errors: ProfileError[] = [];
    for (const item of parsed.slice(0, PROFILE_ERRORS_MAX)) {
      const kind = String((item as any)?.kind ?? '').trim();
      const example = String((item as any)?.example ?? '').trim();
      // Без темы запись бессмысленна; без примера — нормальный случай.
      if (!kind) continue;
      errors.push({
        kind: kind.slice(0, PROFILE_ERROR_KIND_MAX),
        example: example.slice(0, PROFILE_ERROR_EXAMPLE_MAX),
        lastSeen: this.toIso((item as any)?.lastSeen),
      });
    }
    return errors;
  }

  private readMethod(raw: string | null | undefined): { notes?: string } {
    const parsed = this.parseJson(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const notes = String((parsed as any).notes ?? '').trim();
    return notes ? { notes: notes.slice(0, PROFILE_METHOD_MAX) } : {};
  }
}
