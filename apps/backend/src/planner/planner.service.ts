import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppOpensService } from '../app-opens/app-opens.service';
import {
  PLANNER_MIX_TOTAL,
  SettingsService,
  type PlannerSettings,
} from '../settings/settings.service';
import { PlannerActivityTimeEntity } from './entities/activity-time.entity';
import { AddTimeDto } from './dto/add-time.dto';
import { UpdatePlannerGoalDto } from './dto/update-goal.dto';
import {
  PLANNER_MIX_MODULES,
  addDays,
  computeDaysWithoutStudy,
  computeStreak,
  dayIntensity,
  emptyByModule,
  emptyDayCounts,
  lastDates,
  type PlannerDayCounts,
  type PlannerModule,
} from './planner.intensity';

/** Один день недельной витрины «Плана». */
export interface PlannerDay {
  /** Календарный день сервера `YYYY-MM-DD`. */
  date: string;
  /** Баллы интенсивности за день (сумма `byModule`). */
  intensity: number;
  /** Секунды активного времени за день (сумма по модулям). */
  seconds: number;
  /** Интенсивность по модулям — из неё считается фактический микс недели. */
  byModule: Record<PlannerModule, number>;
}

/** Сегодняшний день: факт против цели. */
export interface PlannerToday {
  date: string;
  intensity: number;
  seconds: number;
  /** Дневная цель по интенсивности (`0` — не задана). */
  goalIntensity: number;
}

/** Счётчик открытий приложения (D25) — отдельной строкой, не ломаем метрику. */
export interface PlannerOpens {
  week: number;
  today: number;
  streak: number;
}

/** Ответ `GET /api/planner/stats`. */
export interface PlannerStats {
  today: PlannerToday;
  goal: PlannerSettings;
  /** Ровно 7 дней: от 6 дней назад до сегодня включительно (пустые — нули). */
  days: PlannerDay[];
  /** Дни подряд с интенсивностью > 0; пустой сегодняшний день серию вчера не рвёт. */
  streak: number;
  /** Полных дней (до сегодня) без активности — от первого дня с активностью. */
  daysWithoutStudy: number;
  opens: PlannerOpens;
}

/** Сколько дней показывает недельная витрина. */
const WEEK_DAYS = 7;

/**
 * «План»: интенсивность и время по модулям, цель и streak (этап 8.1).
 *
 * **Что считается на сервере, а что нет.** Интенсивность считается здесь и
 * только здесь — из таблиц, которые уже пишут модули (`reviews`,
 * `exercise_attempts`, `drill_attempts`, `essays`, `session_messages`), поэтому
 * ни один экран не обязан ничего дополнительно отмечать, а веса живут в одном
 * файле (`planner.intensity.ts`). Время действий из данных не выводится — его
 * измеряет клиент и присылает на `POST /api/planner/time` (таблица
 * `planner_activity_time`, агрегат «день + модуль»).
 *
 * **Дни — локальные для сервера** (`date(..., 'localtime')`, как в
 * `AppOpensService`): агрегаты и «сегодня» считает SQLite, `new Date()` для
 * границ дня не используется — иначе «сегодня» разъехалось бы между строкой и
 * агрегатом. Колонки-`datetime` TypeORM пишет в UTC (`mixedDateToUtcDatetimeString`),
 * а `created_at` с дефолтом `datetime('now')` — тоже UTC, поэтому `'localtime'`
 * нужен у всех таблиц без исключения.
 *
 * **Открытия (D25) не смешиваются с активностью.** `streak` и
 * `daysWithoutStudy` считаются по интенсивности > 0, а счётчик открытий
 * приходит из `AppOpensService` как есть и показывается отдельной строкой:
 * метрика «открыл приложение» не должна подменяться метрикой «позанимался».
 */
@Injectable()
export class PlannerService {
  constructor(
    @InjectRepository(PlannerActivityTimeEntity)
    private readonly timeRepo: Repository<PlannerActivityTimeEntity>,
    private readonly settingsService: SettingsService,
    private readonly appOpensService: AppOpensService,
  ) {}

  /**
   * Статистика «Плана»: сегодня, неделя по дням, серия, пропуски, открытия.
   *
   * Считается несколькими короткими SQL-агрегатами (строки таблиц в память не
   * тянем) + чистыми функциями из `planner.intensity.ts`.
   */
  async getStats(): Promise<PlannerStats> {
    const today = await this.today();
    const from = addDays(today, -(WEEK_DAYS - 1));
    const dates = lastDates(today, WEEK_DAYS);

    const [countsByDay, activityDays, secondsByDay, goal, opensStats] = await Promise.all([
      this.loadDayCounts(from, today),
      this.loadActiveDays(),
      this.loadSeconds(from, today),
      this.settingsService.getPlanner(),
      this.appOpensService.getStats(),
    ]);

    const days: PlannerDay[] = dates.map((date) => {
      const counts = countsByDay.get(date) ?? emptyDayCounts();
      const { intensity, byModule } = dayIntensity(counts);
      return {
        date,
        intensity,
        seconds: secondsByDay.get(date) ?? 0,
        byModule,
      };
    });

    const todayDay = days[days.length - 1] ?? {
      date: today,
      intensity: 0,
      seconds: 0,
      byModule: emptyByModule(),
    };

    return {
      today: {
        date: todayDay.date,
        intensity: todayDay.intensity,
        seconds: todayDay.seconds,
        goalIntensity: goal.dailyIntensity,
      },
      goal,
      days,
      streak: computeStreak(activityDays, today),
      daysWithoutStudy: computeDaysWithoutStudy(activityDays, today),
      opens: {
        week: opensStats.week,
        today: opensStats.today,
        streak: opensStats.streak,
      },
    };
  }

  /**
   * Прибавляет секунды к сегодняшнему локальному дню сервера.
   *
   * `INSERT ... ON CONFLICT DO UPDATE` по уникальному ключу `(day, module)`:
   * одна строка на пару «день + модуль», гонки двух вкладок не создают дублей и
   * не теряют секунды (сложение делает сама БД). Диалект SQL — SQLite, как и все
   * агрегаты проекта (`date('now','localtime')`, D7).
   */
  async addTime(dto: AddTimeDto): Promise<{
    ok: true;
    day: string;
    module: PlannerModule;
    seconds: number;
  }> {
    const day = await this.today();

    await this.timeRepo.query(
      `INSERT INTO "planner_activity_time" ("day", "module", "seconds", "updated_at")
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT ("day", "module") DO UPDATE SET
         "seconds" = "planner_activity_time"."seconds" + excluded."seconds",
         "updated_at" = datetime('now')`,
      [day, dto.module, dto.seconds],
    );

    const rows: Array<{ seconds: number | string }> = await this.timeRepo.query(
      `SELECT "seconds" FROM "planner_activity_time" WHERE "day" = ? AND "module" = ?`,
      [day, dto.module],
    );

    return {
      ok: true,
      day,
      module: dto.module,
      // Сколько секунд в этом модуле за сегодня уже накопилось — чтобы клиент
      // и тесты видели результат прибавления, а не гадали.
      seconds: Number(rows[0]?.seconds ?? 0),
    };
  }

  /** Текущая цель «Плана» (`dailyIntensity` + `mix`). */
  async getGoal(): Promise<PlannerSettings> {
    return this.settingsService.getPlanner();
  }

  /**
   * Частичное обновление цели.
   *
   * Присланные поля накладываются на сохранённые, и только потом проверяется
   * сумма микса: `0` — «микс не задан», `100` — задан. Любая другая сумма —
   * `400` с русским сообщением, потому что доли, которые не складываются в
   * целое, нельзя показать прогресс-полосами.
   */
  async updateGoal(dto: UpdatePlannerGoalDto): Promise<PlannerSettings> {
    const current = await this.settingsService.getPlanner();

    const mix = { ...current.mix };
    for (const module of PLANNER_MIX_MODULES) {
      const value = dto.mix?.[module];
      if (value !== undefined) mix[module] = value;
    }

    const sum = PLANNER_MIX_MODULES.reduce((total, module) => total + mix[module], 0);
    if (sum !== 0 && sum !== PLANNER_MIX_TOTAL) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'planner_mix_sum',
        message:
          'Доли разделов должны в сумме давать 100 % — или быть нулями, если микс не задан',
      });
    }

    const next: PlannerSettings = {
      dailyIntensity: dto.dailyIntensity ?? current.dailyIntensity,
      mix,
    };
    return this.settingsService.savePlanner(next);
  }

  /* ───────────────────────── запросы ───────────────────────── */

  /** «Сегодня» по часам БД — тот же день, которым размечены агрегаты. */
  private async today(): Promise<string> {
    const rows: Array<{ today: string }> = await this.timeRepo.query(
      `SELECT date('now', 'localtime') AS "today"`,
    );
    return String(rows[0]?.today ?? '');
  }

  /**
   * Сырые счётчики по дням окна `[from, to]` — по одному запросу на источник.
   *
   * Никакой арифметики в SQL: запросы отдают количества, баллы считают чистые
   * функции. Так вес (`production` = 3, упражнение = 2, …) меняется в одном
   * файле, а не в пяти строках SQL.
   */
  private async loadDayCounts(from: string, to: string): Promise<Map<string, PlannerDayCounts>> {
    const byDay = new Map<string, PlannerDayCounts>();
    const at = (day: string): PlannerDayCounts => {
      let counts = byDay.get(day);
      if (!counts) {
        counts = emptyDayCounts();
        byDay.set(day, counts);
      }
      return counts;
    };

    const [reviews, exercises, drills, chat, essays]: Array<Array<Record<string, unknown>>> =
      await Promise.all([
        this.timeRepo.query(
          `SELECT date("reviewed_at", 'localtime') AS "day", "mode" AS "mode", COUNT(*) AS "count"
           FROM "reviews"
           WHERE date("reviewed_at", 'localtime') BETWEEN ? AND ?
           GROUP BY 1, 2`,
          [from, to],
        ),
        this.timeRepo.query(
          `SELECT date("created_at", 'localtime') AS "day", COUNT(*) AS "count"
           FROM "exercise_attempts"
           WHERE date("created_at", 'localtime') BETWEEN ? AND ?
           GROUP BY 1`,
          [from, to],
        ),
        this.timeRepo.query(
          `SELECT date("created_at", 'localtime') AS "day", COUNT(*) AS "count"
           FROM "drill_attempts"
           WHERE date("created_at", 'localtime') BETWEEN ? AND ?
           GROUP BY 1`,
          [from, to],
        ),
        this.timeRepo.query(
          `SELECT date("created_at", 'localtime') AS "day", COUNT(*) AS "count"
           FROM "session_messages"
           WHERE "role" = 'user' AND date("created_at", 'localtime') BETWEEN ? AND ?
           GROUP BY 1`,
          [from, to],
        ),
        // Сочинение считается по дню создания: колонки «когда отправили» нет, а
        // пишут и отправляют его одним заходом. Черновик и `failed` не в счёт.
        this.timeRepo.query(
          `SELECT date("created_at", 'localtime') AS "day", COALESCE(SUM("word_count"), 0) AS "words"
           FROM "essays"
           WHERE "status" IN ('submitted', 'reviewed') AND "word_count" > 0
             AND date("created_at", 'localtime') BETWEEN ? AND ?
           GROUP BY 1`,
          [from, to],
        ),
      ]);

    for (const row of reviews) {
      const counts = at(String(row.day));
      const mode = String(row.mode ?? '');
      counts.reviewsByMode[mode] = (counts.reviewsByMode[mode] ?? 0) + Number(row.count ?? 0);
    }
    for (const row of exercises) {
      at(String(row.day)).exerciseItems += Number(row.count ?? 0);
    }
    for (const row of drills) {
      at(String(row.day)).drillAttempts += Number(row.count ?? 0);
    }
    for (const row of chat) {
      at(String(row.day)).chatMessages += Number(row.count ?? 0);
    }
    for (const row of essays) {
      at(String(row.day)).essayWords += Number(row.words ?? 0);
    }

    return byDay;
  }

  /**
   * Все дни с активностью (без ограничения окном) — для `streak` и пропусков.
   *
   * Тот же набор источников и те же фильтры, что у `loadDayCounts`: серия не
   * должна опираться на день, который в интенсивность не попал (например, на
   * сочинение с нулём слов). `UNION` сам убирает повторы, поэтому один день
   * оказывается в списке один раз, сколько бы модулей в нём ни было.
   */
  private async loadActiveDays(): Promise<string[]> {
    const rows: Array<{ day: string | null }> = await this.timeRepo.query(`
      SELECT date("reviewed_at", 'localtime') AS "day" FROM "reviews"
      UNION
      SELECT date("created_at", 'localtime') FROM "exercise_attempts"
      UNION
      SELECT date("created_at", 'localtime') FROM "drill_attempts"
      UNION
      SELECT date("created_at", 'localtime') FROM "session_messages" WHERE "role" = 'user'
      UNION
      SELECT date("created_at", 'localtime') FROM "essays"
        WHERE "status" IN ('submitted', 'reviewed') AND "word_count" > 0
    `);

    return rows
      .map((row) => (row.day === null || row.day === undefined ? '' : String(row.day)))
      .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day));
  }

  /** Секунды по дням окна: сумма по всем модулям (модули нужны только в `byModule`). */
  private async loadSeconds(from: string, to: string): Promise<Map<string, number>> {
    const rows: Array<{ day: string; seconds: number | string }> = await this.timeRepo.query(
      `SELECT "day" AS "day", COALESCE(SUM("seconds"), 0) AS "seconds"
       FROM "planner_activity_time"
       WHERE "day" BETWEEN ? AND ?
       GROUP BY "day"`,
      [from, to],
    );

    const byDay = new Map<string, number>();
    for (const row of rows) {
      byDay.set(String(row.day), Math.round(Number(row.seconds ?? 0)));
    }
    return byDay;
  }
}
