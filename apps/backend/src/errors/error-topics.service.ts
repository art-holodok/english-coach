import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ErrorTopicEntity } from './entities/error-topic.entity';
import { ERROR_TOPIC_SEEDS } from './error-topics.seed';

/** Тема справочника в том виде, в каком её видит API и промпт дистилляции. */
export interface ErrorTopic {
  code: string;
  labelRu: string;
  weight: number;
}

/**
 * Справочник тем ошибок (`error_topics`) — данные, а не код (D29).
 *
 * Что делает сервис:
 *  - наполняет справочник при старте (`onModuleInit`) идемпотентным `upsert` по
 *    `code`: новые темы из `error-topics.seed.ts` появляются сами, подписи и
 *    веса обновляются, а `drill_recipe_json`, выставленный руками, не затирается;
 *  - отдаёт список активных тем для промпта дистилляции и подписи для витрины.
 *
 * Ошибка сида не валит старт API (как бэкфилл карточек): без справочника
 * дистилляция просто отбросит все темы, а чат и повторение продолжат работать.
 */
@Injectable()
export class ErrorTopicsService implements OnModuleInit {
  private readonly logger = new Logger(ErrorTopicsService.name);

  constructor(
    @InjectRepository(ErrorTopicEntity)
    private readonly topics: Repository<ErrorTopicEntity>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const changed = await this.seed();
      if (changed > 0) {
        this.logger.log(`Справочник тем ошибок: добавлено ${changed} новых тем`);
      }
    } catch (e) {
      this.logger.warn(
        `Не удалось наполнить справочник тем ошибок: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  /**
   * Идемпотентный сид справочника. Возвращает число затронутых строк.
   *
   * `ON CONFLICT(code) DO UPDATE` — обновление без пересоздания таблицы;
   * `drill_recipe_json` берётся из БД, если он там уже есть (`COALESCE`), чтобы
   * сид не стирал рецепт отработки, добавленный позже.
   */
  async seed(): Promise<number> {
    const countRows: Array<{ total: number | string }> = await this.topics.query(
      `SELECT COUNT(*) AS total FROM "error_topics"`,
    );
    const before = Number(countRows?.[0]?.total ?? 0);

    for (const topic of ERROR_TOPIC_SEEDS) {
      await this.topics.query(
        `
          INSERT INTO "error_topics" ("code", "label_ru", "weight", "drill_recipe_json", "active")
          VALUES (?, ?, ?, ?, 1)
          ON CONFLICT ("code") DO UPDATE SET
            "label_ru" = excluded."label_ru",
            "weight" = excluded."weight",
            "drill_recipe_json" = COALESCE("error_topics"."drill_recipe_json", excluded."drill_recipe_json"),
            "active" = 1
        `,
        [topic.code, topic.labelRu, topic.weight, JSON.stringify(topic.drillRecipe)],
      );
    }

    const afterRows: Array<{ total: number | string }> = await this.topics.query(
      `SELECT COUNT(*) AS total FROM "error_topics"`,
    );
    return Math.max(0, Number(afterRows?.[0]?.total ?? 0) - before);
  }

  /** Справочник для экрана и фильтров: все темы по коду, включая скрытые. */
  async list(): Promise<Array<ErrorTopic & { active: boolean }>> {
    const rows = await this.topics.find({ order: { code: 'ASC' } });
    return rows.map((row) => ({
      code: row.code,
      labelRu: row.labelRu,
      weight: row.weight,
      active: row.active,
    }));
  }

  /** Активные темы — то, что видит модель в промпте и что принимается в журнал. */
  async active(): Promise<ErrorTopic[]> {
    const rows = await this.topics.find({ where: { active: true }, order: { code: 'ASC' } });
    return rows.map((row) => ({ code: row.code, labelRu: row.labelRu, weight: row.weight }));
  }

  /** Коды активных тем множеством — быстрая проверка «тема из справочника?». */
  async activeCodes(): Promise<Set<string>> {
    return new Set((await this.active()).map((topic) => topic.code));
  }

  /** Веса активных тем: `code → weight` (оценка уровня и приоритет фокуса). */
  async weights(): Promise<Map<string, number>> {
    return new Map((await this.active()).map((topic) => [topic.code, topic.weight]));
  }

  /** Подписи: `code → labelRu` (витрина прогресса и `GET /api/progress/errors`). */
  async labels(): Promise<Map<string, string>> {
    const rows = await this.topics.find();
    return new Map(rows.map((row) => [row.code, row.labelRu]));
  }
}
