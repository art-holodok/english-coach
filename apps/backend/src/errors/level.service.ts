import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LearnerProfileEntity } from '../profile/entities/learner-profile.entity';
import { ProfileService, type LevelHistoryEntry } from '../profile/profile.service';

/** Сигнал уровня из разбора: «текст слабее / такой же / сильнее» текущей ступени. */
export type LevelSignal = 'lower' | 'same' | 'higher';

/** Ступени CEFR по возрастанию (та же лестница, что в профиле). */
export const CEFR_LADDER = ['A1', 'A2', 'B1', 'B1+', 'B2', 'C1', 'C2'] as const;

/** Сколько сигналов храним: нужно 3 подряд, остальное — только для наглядности. */
const SIGNALS_MAX = 6;

/** Сколько одинаковых сигналов подряд нужно, чтобы сдвинуть уровень (гистерезис D29). */
export const CONFIRM_STREAK = 3;

/** С какой ступени начинаем, если уровень ещё не определён. */
const DEFAULT_LEVEL = 'B1';

/**
 * Порог «плотности ошибок» на 100 слов по весам тем: выше — сигнал «ниже»,
 * ниже — «выше», между — «тот же». Пороги грубые намеренно: это не измерение
 * уровня, а свидетельство, которое ещё проходит гистерезис.
 */
export const ERROR_RATE_HIGH = 12;
export const ERROR_RATE_LOW = 4;

/** База оценки 0..100 по ступени — из неё считаются навыки. */
const LEVEL_BASE_SCORE: Record<string, number> = {
  A1: 15,
  A2: 30,
  B1: 50,
  'B1+': 60,
  B2: 70,
  C1: 85,
  C2: 97,
};

/** Темы, которые считаем «лексикой» для оценки навыка `vocabulary`. */
const LEXICAL_TOPICS = new Set(['collocations', 'phrasal_verbs', 'spelling', 'plural_forms']);

/** Один сохранённый сигнал (`level_signals_json` профиля). */
export interface StoredLevelSignal {
  signal: LevelSignal;
  /** Откуда: `chat` | `review` | `essay` | `drill`. */
  source: string;
  /** id источника внутри вида. */
  sourceId: number | null;
  /** Короткое пояснение без текста владельца (например «плотность ошибок 3.2/100 слов»). */
  reason: string;
  /** Когда получен (ISO, UTC). */
  at: string;
}

/** Итог применения сигнала: сдвинулся ли уровень и чем это записано в историю. */
export interface LevelSignalResult {
  /** Уровень после применения (текущий или новый). */
  level: string | null;
  /** `true` — уровень сменился, в `levelHistoryJson` добавлена запись. */
  changed: boolean;
  /** Добавленная запись истории (только при `changed`). */
  entry: LevelHistoryEntry | null;
  /** Сколько одинаковых сигналов подряд уже накопилось (0 — не совпадают). */
  streak: number;
}

/** Оценки по навыкам (0..100) — три числа для `progress_snapshots.level_json`. */
export interface SkillScores {
  grammar: number;
  vocabulary: number;
  writing: number;
}

/** Ступень на шаг выше/ниже; вне лестницы — ближайшая. */
export function stepLevel(current: string | null, direction: 'higher' | 'lower'): string {
  const base = (current ?? DEFAULT_LEVEL).trim().toUpperCase();
  const knownIndex = (CEFR_LADDER as readonly string[]).indexOf(base);
  // Неизвестная ступень (`B2+` руками в БД) — начинаем с ближайшей известной.
  const index = knownIndex >= 0 ? knownIndex : CEFR_LADDER.indexOf(DEFAULT_LEVEL);

  const next = index + (direction === 'higher' ? 1 : -1);
  const bounded = Math.min(Math.max(next, 0), CEFR_LADDER.length - 1);
  return CEFR_LADDER[bounded];
}

/**
 * Сигнал по плотности ошибок: много ошибок → «ниже», мало → «выше».
 * `weightedPer100` — вес ошибок темы (1..5) на 100 слов текста.
 */
export function signalFromErrorRate(weightedPer100: number): LevelSignal {
  if (!Number.isFinite(weightedPer100)) return 'same';
  if (weightedPer100 >= ERROR_RATE_HIGH) return 'lower';
  if (weightedPer100 <= ERROR_RATE_LOW) return 'higher';
  return 'same';
}

/**
 * Свести сигнал LLM и сигнал по плотности ошибок.
 *
 * Правило: два свидетельства важнее одного. Если LLM и плотность ошибок
 * расходятся — считаем сигнал «тот же» (двигать уровень на противоречии нельзя,
 * гистерезис и так требует трёх совпадений).
 */
export function combineLevelSignals(
  llmSignal: LevelSignal | undefined,
  rateSignal: LevelSignal | undefined,
): LevelSignal | undefined {
  if (llmSignal && rateSignal) return llmSignal === rateSignal ? llmSignal : 'same';
  return llmSignal ?? rateSignal;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Человеческая подпись сигнала для записи истории (без текста владельца). */
function signalReasonRu(signal: LevelSignal): string {
  if (signal === 'higher') return 'выше';
  if (signal === 'lower') return 'ниже';
  return 'тот же';
}

/**
 * Уровень под капотом (D29): пользователь его не вводит и не подтверждает.
 *
 * Как это работает:
 *  1. каждый фоновый разбор даёт **сигнал** (`lower` / `same` / `higher` от
 *     модели плюс сигнал по плотности ошибок с весами тем);
 *  2. сигналы копятся в `learner_profile.level_signals_json` (последние 6);
 *  3. уровень сдвигается на одну ступень только когда **три подряд** сигнала
 *     совпали и они не `same` — это гистерезис: одна сессия уровень не двигает
 *     и «качели» от шумных free-моделей невозможны;
 *  4. каждая смена **дописывает** `{ level, confirmedAt, reason }` в
 *     `levelHistoryJson` профиля — история не перезаписывается (как `reviews`).
 *
 * Тот же расчёт даёт три оценки по навыкам (`grammar`/`vocabulary`/`writing`,
 * 0..100) для недельных срезов: база от ступени минус плотность ошибок
 * соответствующих тем.
 */
@Injectable()
export class LevelService {
  private readonly logger = new Logger(LevelService.name);

  constructor(
    @InjectRepository(LearnerProfileEntity)
    private readonly profiles: Repository<LearnerProfileEntity>,
    private readonly profile: ProfileService,
  ) {}

  /** Текущий уровень CEFR (или `null`, если ещё не определён). */
  async current(): Promise<string | null> {
    const profile = await this.profile.get();
    return profile.level ?? null;
  }

  /** Сохранённые сигналы профиля (последние 6, старые — в начале). */
  async signals(): Promise<StoredLevelSignal[]> {
    // Строку профиля создаёт `ProfileService.get()` — после него чтение безопасно.
    await this.profile.get();
    const row = await this.profiles.findOne({ where: { id: 1 } });
    return this.readSignals(row?.levelSignalsJson);
  }

  /**
   * Записать сигнал и, если накопилось три одинаковых подряд, сдвинуть уровень.
   *
   * Ничего не бросает наружу: уровень — производная величина, из-за неё фоновый
   * разбор не должен падать (в худшем случае сигнал просто не учтётся).
   */
  async recordSignal(input: {
    signal: LevelSignal;
    source: string;
    sourceId?: number | null;
    reason: string;
  }): Promise<LevelSignalResult> {
    const profile = await this.profile.get();
    const current = profile.level ?? null;
    const signals = (await this.signals()).slice(-SIGNALS_MAX);

    signals.push({
      signal: input.signal,
      source: input.source,
      sourceId: input.sourceId ?? null,
      reason: input.reason.slice(0, 120),
      at: new Date().toISOString(),
    });

    const last = signals.slice(-CONFIRM_STREAK);
    const streak =
      last.length === CONFIRM_STREAK && last.every((item) => item.signal === input.signal)
        ? CONFIRM_STREAK
        : 0;

    const patch: Partial<LearnerProfileEntity> = {};

    if (streak > 0 && input.signal !== 'same') {
      const level = stepLevel(current, input.signal === 'higher' ? 'higher' : 'lower');

      if (level !== current) {
        const entry: LevelHistoryEntry = {
          level,
          confirmedAt: new Date().toISOString(),
          reason: `3 сигнала «${signalReasonRu(input.signal)}» подряд`,
        };
        const history = [...profile.levelHistory, entry].slice(-50);

        patch.level = level;
        patch.levelHistoryJson = JSON.stringify(history);
        // Сигналы, которые сдвинули уровень, «израсходованы» — копим заново.
        patch.levelSignalsJson = '[]';

        this.logger.log(`Уровень: ${current ?? '(не задан)'} → ${level} (3 сигнала подряд)`);
        await this.profiles.update(1, patch);

        return { level, changed: true, entry, streak };
      }

      // Дошли до края лестницы — ступень менять некуда, сигналы сбрасываем.
      this.logger.log(`Уровень: ступень ${level} — дальше двигаться некуда, сигналы сброшены`);
      await this.profiles.update(1, { levelSignalsJson: '[]' });
      return { level: current, changed: false, entry: null, streak };
    }

    patch.levelSignalsJson = JSON.stringify(signals.slice(-SIGNALS_MAX));
    await this.profiles.update(1, patch);
    return { level: current, changed: false, entry: null, streak };
  }

  /**
   * Оценки по навыкам 0..100 для недельного среза.
   *
   * `weightedPer100` — плотность ошибок с весами тем (грамматика),
   * `allPer100` — плотность всех событий (письмо),
   * `lexicalPer100` — плотность лексических тем (словарь).
   * База — ступень уровня: одна и та же плотность ошибок даёт разные числа на
   * A2 и на C1, поэтому «прогресс по навыкам» не выглядит как «стало хуже».
   */
  skillScores(input: {
    level: string | null;
    weightedPer100: number;
    allPer100: number;
    lexicalPer100: number;
  }): SkillScores {
    const base = LEVEL_BASE_SCORE[(input.level ?? DEFAULT_LEVEL).trim().toUpperCase()] ?? LEVEL_BASE_SCORE[DEFAULT_LEVEL];

    return {
      grammar: clampScore(base - 2.5 * (input.weightedPer100 || 0)),
      vocabulary: clampScore(base - 2 * (input.lexicalPer100 || 0)),
      writing: clampScore(base - 1.5 * (input.allPer100 || 0)),
    };
  }

  /** Является ли тема «лексической» (для оценки навыка `vocabulary`). */
  static isLexicalTopic(code: string): boolean {
    return LEXICAL_TOPICS.has(code);
  }

  // ───────────────────────── внутреннее ─────────────────────────

  /** Разбор `level_signals_json`: битое значение — пустой список, а не падение. */
  private readSignals(raw: string | null | undefined): StoredLevelSignal[] {
    if (!raw) return [];

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.logger.warn('Профиль: level_signals_json содержит не JSON — беру пустой список');
      return [];
    }
    if (!Array.isArray(parsed)) return [];

    const signals: StoredLevelSignal[] = [];
    for (const item of parsed.slice(-SIGNALS_MAX)) {
      const signal = String((item as any)?.signal ?? '').trim() as LevelSignal;
      if (signal !== 'lower' && signal !== 'same' && signal !== 'higher') continue;
      signals.push({
        signal,
        source: String((item as any)?.source ?? '').slice(0, 16),
        sourceId: Number.isFinite(Number((item as any)?.sourceId)) ? Number((item as any).sourceId) : null,
        reason: String((item as any)?.reason ?? '').slice(0, 120),
        at: String((item as any)?.at ?? ''),
      });
    }
    return signals;
  }
}
