import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppOpenEntity } from './entities/app-open.entity';

/** Один день в статистике открытий: `YYYY-MM-DD` и число открытий. */
export interface AppOpensDay {
  date: string;
  count: number;
}

/** Ответ `GET /api/app-opens/stats`. */
export interface AppOpensStats {
  /** Всего открытий за всё время. */
  total: number;
  /** Открытия за последние 7 календарных дней, включая сегодня. */
  week: number;
  /** Открытия за сегодня. */
  today: number;
  /**
   * Серия календарных дней с хотя бы одним открытием, заканчивающаяся сегодня
   * или вчера: пока сегодняшнего открытия нет, вчерашняя серия не рвётся.
   */
  streak: number;
  /** Ровно 7 дней: от 6 дней назад до сегодня включительно (пустые дни — `count: 0`). */
  days: AppOpensDay[];
}

/** Источник открытия по умолчанию (браузер/веб-приложение). */
const DEFAULT_SOURCE = 'web';

/**
 * Счётчик открытий приложения.
 *
 * Все агрегаты считает SQLite (проект живёт на SQLite — D7): и запись, и статистика
 * используют одно и то же представление времени — функции `datetime()` / `date()`.
 * Смешивать их с `new Date()` нельзя: сервер может быть в другой таймзоне, и «сегодня»
 * разъедется между строкой и агрегатом. Календарные дни — локальные для сервера
 * (`date(..., 'localtime')`), поэтому «сегодня» совпадает с тем, что видит владелец.
 */
@Injectable()
export class AppOpensService {
  private readonly logger = new Logger(AppOpensService.name);

  constructor(
    @InjectRepository(AppOpenEntity)
    private readonly appOpensRepo: Repository<AppOpenEntity>,
  ) {}

  /**
   * Записывает одно открытие приложения.
   *
   * Время ставит БД (`datetime('now')`, UTC-строка) — так запись и агрегаты живут
   * в одном времени. Ошибку записи не пробрасываем: счётчик — фоновая метрика,
   * из-за него фронтенд не должен видеть ошибку или ждать ответа.
   */
  async register(): Promise<{ ok: true }> {
    try {
      await this.appOpensRepo.insert({
        source: DEFAULT_SOURCE,
        occurredAt: () => "datetime('now')",
      });
    } catch (e) {
      this.logger.warn(
        `Не удалось записать открытие приложения: ${e instanceof Error ? e.message : e}`,
      );
    }
    return { ok: true };
  }

  /**
   * Статистика открытий: всего / за неделю / за сегодня / серия дней / по дням.
   *
   * Три SQL-запроса (агрегаты, серия, разбивка по дням) — строки таблицы в память
   * не тянем. Дни без открытий получаются через рекурсивный CTE + LEFT JOIN,
   * поэтому `days` всегда ровно 7 элементов и отсортирован по возрастанию даты.
   */
  async getStats(): Promise<AppOpensStats> {
    // «Сегодня» в локальной зоне сервера; границы недели — те же календарные дни.
    const totals: Array<{ total: number | string; week: number | string; today: number | string }> =
      await this.appOpensRepo.query(`
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(
            CASE
              WHEN date(occurred_at, 'localtime') = date('now', 'localtime') THEN 1
              ELSE 0
            END
          ), 0) AS today,
          COALESCE(SUM(
            CASE
              WHEN date(occurred_at, 'localtime')
                BETWEEN date('now', '-6 days', 'localtime') AND date('now', 'localtime')
              THEN 1
              ELSE 0
            END
          ), 0) AS week
        FROM "app_opens"
      `);

    const dayRows: Array<{ date: string; count: number | string }> = await this.appOpensRepo.query(`
      WITH RECURSIVE days(d) AS (
        SELECT date('now', '-6 days', 'localtime')
        UNION ALL
        SELECT date(d, '+1 day') FROM days WHERE d < date('now', 'localtime')
      )
      SELECT days.d AS date, COUNT(app_opens.id) AS count
      FROM days
      LEFT JOIN "app_opens"
        ON date("app_opens"."occurred_at", 'localtime') = days.d
      GROUP BY days.d
      ORDER BY days.d
    `);

    // Серия дней: спускаемся от «сегодня» (или от «вчера», если сегодня ещё не
    // открывали) назад по одному дню и останавливаемся на первом дне без открытий.
    // Рекурсивный CTE вместо выгрузки дат в память: считается на стороне БД.
    const streakRows: Array<{ streak: number | string }> = await this.appOpensRepo.query(`
      WITH RECURSIVE streak(d) AS (
        SELECT (
          SELECT CASE
            WHEN EXISTS (SELECT 1 FROM "app_opens" WHERE date(occurred_at, 'localtime') = date('now', 'localtime'))
              THEN date('now', 'localtime')
            WHEN EXISTS (SELECT 1 FROM "app_opens" WHERE date(occurred_at, 'localtime') = date('now', '-1 day', 'localtime'))
              THEN date('now', '-1 day', 'localtime')
          END
        ) AS d
        UNION ALL
        SELECT date(streak.d, '-1 day') FROM streak
        WHERE streak.d IS NOT NULL
          AND EXISTS (SELECT 1 FROM "app_opens" WHERE date(occurred_at, 'localtime') = date(streak.d, '-1 day'))
      )
      SELECT COUNT(*) AS streak FROM streak WHERE d IS NOT NULL
    `);

    const summary = totals[0] ?? { total: 0, week: 0, today: 0 };

    return {
      total: Number(summary.total ?? 0),
      week: Number(summary.week ?? 0),
      today: Number(summary.today ?? 0),
      streak: Number(streakRows[0]?.streak ?? 0),
      days: dayRows.map((row) => ({
        date: String(row.date),
        count: Number(row.count ?? 0),
      })),
    };
  }
}
