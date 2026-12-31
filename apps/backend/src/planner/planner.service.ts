import { BadRequestException, HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { z } from 'zod';
import { AppOpensService } from '../app-opens/app-opens.service';
import { fallbackModel } from '../llm/llm-catalog';
import { LlmService } from '../llm/llm.service';
import type { LlmMessage } from '../llm/llm.types';
import { ProfileService } from '../profile/profile.service';
import {
  PLANNER_MIX_TOTAL,
  SettingsService,
  type PlannerSettings,
} from '../settings/settings.service';
import { PlannerActivityTimeEntity } from './entities/activity-time.entity';
import { AddTimeDto } from './dto/add-time.dto';
import { UpdatePlannerGoalDto } from './dto/update-goal.dto';
import { UpdatePlannerPlanDto } from './dto/update-plan.dto';
import {
  PLANNER_MIX_MODULES,
  addDays,
  computeDaysWithoutStudy,
  computeStreak,
  dayIntensity,
  diffDays,
  emptyByModule,
  emptyDayCounts,
  lastDates,
  roundIntensity,
  type PlannerDayCounts,
  type PlannerMixModule,
  type PlannerModule,
} from './planner.intensity';
import {
  PLAN_FACT_DAYS,
  PLAN_PROPOSAL_MAX_TOKENS,
  PLAN_PROPOSAL_TEMPERATURE,
  PLAN_SKILLS,
  buildPlanProposalMessages,
  computeDrift,
  emptyPlannerPlan,
  emptyPlanSkills,
  isPlanDate,
  normalizePlanProposal,
  readPlanMinutes,
  readPlanSkills,
  type PlanProposalFact,
  type PlanSkills,
  type PlannerDrift,
  type PlannerPlan,
  type PlannerProposal,
} from './planner.plan';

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

/** Цель «Плана» как её видят API (`GET/PATCH /goal`) и блок «Сегодня». */
export interface PlannerGoal {
  dailyIntensity: number;
  mix: Record<PlannerMixModule, number>;
}

/** Ответ `GET /api/planner/stats`. */
export interface PlannerStats {
  today: PlannerToday;
  goal: PlannerGoal;
  /** Ровно 7 дней: от 6 дней назад до сегодня включительно (пустые — нули). */
  days: PlannerDay[];
  /** Дни подряд с интенсивностью > 0; пустой сегодняшний день серию вчера не рвёт. */
  streak: number;
  /** Полных дней (до сегодня) без активности — от первого дня с активностью. */
  daysWithoutStudy: number;
  opens: PlannerOpens;
  /**
   * Подсказка «план великоват / маловат» по факту недели (этап 8.2).
   *
   * Чистое правило (`computeDrift` в `planner.plan.ts`): цель `0` — `null`;
   * ≥5 из 7 дней ниже половины цели — `under`, выше полутора целей — `over`.
   * Цель при этом **никогда не меняется автоматически**: это только подсказка.
   */
  drift: PlannerDrift;
}

/** Сколько дней показывает недельная витрина. */
const WEEK_DAYS = 7;

/**
 * Схема ответа модели на `POST /api/planner/plan/propose`.
 *
 * Строгая по форме и мягкая к значениям: числа могут прийти строкой
 * (`"40"`), а `mix` — неполным объектом. Что из этого получается — доводит до
 * контракта `PATCH /goal` чистая функция `normalizePlanProposal`: модель может
 * ошибиться, а контракт — нет (тот же приём, что у темы сочинения).
 */
const planNumber = z.union([z.number(), z.string()]);
const planProposalSchema = z.object({
  dailyIntensity: planNumber.optional(),
  daily_intensity: planNumber.optional(),
  mix: z
    .object({
      cards: planNumber.optional(),
      exercises: planNumber.optional(),
      essays: planNumber.optional(),
      chat: planNumber.optional(),
      reading: planNumber.optional(),
    })
    .partial()
    .optional(),
  rationale: z.string().optional(),
  why: z.string().optional(),
});

/**
 * Коды шлюза → HTTP-статус и русский текст для предложения плана.
 *
 * То же, что у темы сочинения (`essays.service.ts`): `502` — модель ответила не
 * по формату, `503` — модель недоступна, `429` — дневной лимит токенов. Без
 * модели анкета не теряется: она уже сохранена, план можно попросить ещё раз.
 */
const PLAN_LLM_ERRORS: Record<string, { status: number; message: string }> = {
  llm_budget_exceeded: {
    status: 429,
    message:
      'Дневной лимит токенов исчерпан — предложение плана вернётся завтра. Ответы анкеты сохранены — попробуйте ещё раз позже.',
  },
  llm_unavailable: {
    status: 503,
    message: 'Репетитор сейчас не отвечает. Попробуйте через минуту — ответы анкеты сохранены.',
  },
  llm_model_unavailable: {
    status: 503,
    message: 'Выбранная модель недоступна. Повторите — сервер попробует другую.',
  },
  llm_invalid_json: {
    status: 502,
    message: 'Модель ответила не по формату. Попробуйте ещё раз — ответы анкеты сохранены.',
  },
  llm_paid_model_forbidden: {
    status: 503,
    message:
      'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  },
};

/** Сколько символов технической причины отдаём в `details` (как в чате). */
const ERROR_DETAILS_MAX = 200;

/** Ошибка шлюза → HTTP-ответ с кодом и русским текстом (без стектрейса). */
function planLlmError(code: string, details: string): HttpException {
  const mapped = PLAN_LLM_ERRORS[code] ?? PLAN_LLM_ERRORS.llm_unavailable;
  return new HttpException(
    {
      code,
      message: mapped.message,
      details: String(details ?? '').slice(0, ERROR_DETAILS_MAX),
    },
    mapped.status,
  );
}

/**
 * «План»: интенсивность и время по модулям, цель, анкета и репетитор (8.1 + 8.2).
 *
 * **Что считается на сервере, а что нет.** Интенсивность считается здесь и
 * только здесь — из таблиц, которые уже пишут модули (`reviews`,
 * `exercise_attempts`, `textbook_attempts`, `drill_attempts`, `essays`, `session_messages`,
 * `reading_events`), поэтому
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
  private readonly logger = new Logger(PlannerService.name);

  constructor(
    @InjectRepository(PlannerActivityTimeEntity)
    private readonly timeRepo: Repository<PlannerActivityTimeEntity>,
    private readonly settingsService: SettingsService,
    private readonly appOpensService: AppOpensService,
    private readonly profileService: ProfileService,
    private readonly llm: LlmService,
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
      goal: goalOf(goal),
      days,
      streak: computeStreak(activityDays, today),
      daysWithoutStudy: computeDaysWithoutStudy(activityDays, today),
      opens: {
        week: opensStats.week,
        today: opensStats.today,
        streak: opensStats.streak,
      },
      // Дрейф — только подсказка по факту недели: цель не меняется.
      drift: computeDrift(days, goal.dailyIntensity),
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

  /** Текущая цель «Плана» (`dailyIntensity` + `mix`) — без подсекции анкеты. */
  async getGoal(): Promise<PlannerGoal> {
    return goalOf(await this.settingsService.getPlanner());
  }

  /**
   * Частичное обновление цели.
   *
   * Присланные поля накладываются на сохранённые, и только потом проверяется
   * сумма микса: `0` — «микс не задан», `100` — задан. Любая другая сумма —
   * `400` с русским сообщением, потому что доли, которые не складываются в
   * целое, нельзя показать прогресс-полосами.
   *
   * Анкета (`plan`) при этом сохраняется как была: у неё своя ручка
   * (`PATCH /api/planner/plan`).
   */
  async updateGoal(dto: UpdatePlannerGoalDto): Promise<PlannerGoal> {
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
      plan: current.plan,
    };
    return goalOf(await this.settingsService.savePlanner(next));
  }

  /* ───────────────────────── анкета и репетитор (8.2) ───────────────────────── */

  /** `GET /api/planner/plan` — ответы анкеты и последнее предложение модели. */
  async getPlan(): Promise<PlannerPlan> {
    const settings = await this.settingsService.getPlanner();
    return settings.plan ?? emptyPlannerPlan();
  }

  /**
   * `PATCH /api/planner/plan` — частичное обновление ответов анкеты.
   *
   * Порядок: наложить присланные поля на сохранённые → проверить **сочетание**
   * полей (ступень только при «поднять уровень», срок — строго в будущем) →
   * сохранить всю секцию `planner` (цель и микс не трогаем).
   *
   * `null` в поле — осознанное «стёр ответ»: `kind: null` возвращает анкету к
   * дефолту (`kind: null`, нулевые приоритеты), и тогда ни строки о цели в
   * промпте репетитора, ни кнопки «Предложить план» нет.
   *
   * `skills` — частично: присланные навыки накладываются на сохранённые
   * (шкала `0..10`, санитизация — `readPlanSkills`). Проценты микса рукой больше
   * не вводятся: целевой микс считается из приоритетов чистой функцией
   * `skillsToMix` (идёт в промпт `propose`), а сама цель по-прежнему сохраняется
   * ручкой `PATCH /api/planner/goal`.
   */
  async updatePlan(dto: UpdatePlannerPlanDto): Promise<PlannerPlan> {
    const current = await this.settingsService.getPlanner();
    const source = current.plan ?? emptyPlannerPlan();
    const plan: PlannerPlan = { ...source, skills: readPlanSkills(source.skills) };

    if (dto.kind !== undefined) {
      plan.kind = dto.kind ?? null;
      // Ступень имеет смысл только у «поднять уровень»: при смене режима (или
      // очистке анкеты) старую цель по уровню не тащим.
      if (plan.kind !== 'level_up') delete plan.targetLevel;
    }
    if (dto.targetLevel !== undefined) {
      if (dto.targetLevel === null || dto.targetLevel === '') delete plan.targetLevel;
      else plan.targetLevel = dto.targetLevel;
    }
    if (dto.deadline !== undefined) {
      if (dto.deadline === null || dto.deadline === '') delete plan.deadline;
      else plan.deadline = dto.deadline;
    }
    if (dto.minutesPerDay !== undefined) {
      if (dto.minutesPerDay === null) delete plan.minutesPerDay;
      else plan.minutesPerDay = dto.minutesPerDay;
    }
    if (dto.skills) {
      const merged: PlanSkills = { ...emptyPlanSkills(), ...plan.skills };
      for (const skill of PLAN_SKILLS) {
        const value = dto.skills[skill];
        if (typeof value === 'number' && Number.isFinite(value)) merged[skill] = value;
      }
      plan.skills = readPlanSkills(merged);
    }

    // Ступень «до какого уровня» — только в режиме «поднять уровень»:
    // «поддерживать A2» — не ответ, а путаница, и в промпте она читалась бы
    // как противоречие.
    if (plan.targetLevel !== undefined && plan.kind !== 'level_up') {
      throw new BadRequestException({
        statusCode: 400,
        code: 'planner_plan_target_level',
        message:
          'Уровень цели можно выбрать только в режиме «Поднять уровень» — включите его или уберите ступень',
      });
    }

    // Срок — настоящая календарная дата и строго позже сегодняшнего локального
    // дня сервера (тот же день, которым размечены агрегаты «Плана»).
    if (plan.deadline !== undefined) {
      const today = await this.today();
      const daysLeft = isPlanDate(plan.deadline) ? diffDays(today, plan.deadline) : NaN;
      if (!Number.isFinite(daysLeft) || daysLeft <= 0) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'planner_plan_deadline',
          message: 'Срок должен быть в будущем — выберите дату после сегодняшней',
        });
      }
    }

    if (plan.minutesPerDay !== undefined && readPlanMinutes(plan.minutesPerDay) === null) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'planner_plan_minutes',
        message: 'Минут в день должно быть целым числом от 5 до 480',
      });
    }

    const saved = await this.settingsService.savePlanner({ ...current, plan });
    return saved.plan;
  }

  /**
   * `POST /api/planner/plan/propose` — предложение плана от модели.
   *
   * Вход — профиль (уровень, цели-строки, частые ошибки), ответы анкеты и факт
   * за последние 14 дней (интенсивность и время, серия). Выход — `{
   * dailyIntensity, mix, rationale }`, приведённый к границам `PATCH /goal`
   * (`normalizePlanProposal`), плюс `generatedAt`.
   *
   * **Предложение не применяется само**: оно сохраняется в `plan.proposed` и
   * возвращается на экран карточкой — цель меняется только кнопкой «Сохранить
   * цель» (`PATCH /api/planner/goal`). Без ответа на анкету (`kind: null`) ручка
   * отвечает `400` с подсказкой: собирать план «из ничего» бессмысленно.
   *
   * Ошибки модели — `503`-семейство с кодом шлюза (как у темы сочинения);
   * ответы анкеты при этом целы.
   */
  async proposePlan(): Promise<PlannerProposal> {
    const settings = await this.settingsService.getPlanner();
    const plan = settings.plan ?? emptyPlannerPlan();

    if (!plan.kind) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'planner_plan_empty',
        message:
          'Сначала ответьте на вопросы о цели — без них непонятно, какой план собирать',
      });
    }

    const [today, profile] = await Promise.all([this.today(), this.profileService.get()]);
    const fact = await this.loadPlanFact(settings.dailyIntensity, settings.mix, today);

    const messages = buildPlanProposalMessages(
      plan,
      {
        level: profile.level,
        goals: Array.isArray(profile.goals) ? profile.goals : [],
        errors: (profile.errors ?? []).map((error) => ({
          kind: error.kind,
          example: error.example,
        })),
      },
      fact,
    );

    const data = await this.requestProposal(messages);
    const proposal: PlannerProposal = {
      ...normalizePlanProposal(data),
      generatedAt: new Date().toISOString(),
    };

    await this.settingsService.savePlanner({ ...settings, plan: { ...plan, proposed: proposal } });
    return proposal;
  }

  /**
   * Факт за окно `PLAN_FACT_DAYS` (14 дней) для промпта предложения.
   *
   * Те же SQL-агрегаты и те же веса, что у недельной витрины, — меняется только
   * окно (`loadDayCounts`/`loadSeconds` уже параметризованы датами). Секунды
   * берём суммой по модулям: для модели важно «сколько всего сидел», а разрез
   * времени по разделам ничего не добавит к разрезу интенсивности.
   */
  private async loadPlanFact(
    goalIntensity: number,
    mix: Record<PlannerMixModule, number>,
    today: string,
  ): Promise<PlanProposalFact> {
    const from = addDays(today, -(PLAN_FACT_DAYS - 1));
    const dates = lastDates(today, PLAN_FACT_DAYS);

    const [countsByDay, secondsByDay, activityDays] = await Promise.all([
      this.loadDayCounts(from, today),
      this.loadSeconds(from, today),
      this.loadActiveDays(),
    ]);

    const byModule = emptyByModule();
    let intensityTotal = 0;
    let activeDays = 0;
    let secondsTotal = 0;

    for (const date of dates) {
      const { intensity, byModule: dayByModule } = dayIntensity(
        countsByDay.get(date) ?? emptyDayCounts(),
      );
      intensityTotal += intensity;
      if (intensity > 0) activeDays += 1;
      for (const module of Object.keys(byModule) as PlannerModule[]) {
        byModule[module] = roundIntensity(byModule[module] + (dayByModule[module] ?? 0));
      }
      secondsTotal += secondsByDay.get(date) ?? 0;
    }

    return {
      windowDays: PLAN_FACT_DAYS,
      activeDays,
      streak: computeStreak(activityDays, today),
      intensityTotal: roundIntensity(intensityTotal),
      intensityPerDay: roundIntensity(intensityTotal / PLAN_FACT_DAYS),
      intensityByModule: byModule,
      secondsTotal,
      goalIntensity,
      mix: { ...mix },
    };
  }

  /**
   * Структурированный вызов модели для плана — с повтором на модели каталога.
   *
   * Модель — «мозг программы» (`settings.llm.brain`), как у темы сочинения:
   * ответ — строгий JSON. Снятая с производства модель (`llm_model_unavailable`)
   * один раз заменяется дефолтной из каталога — это смена модели, а не отказ.
   */
  private async requestProposal(
    messages: LlmMessage[],
  ): Promise<z.infer<typeof planProposalSchema>> {
    const brain = (await this.settingsService.getLlm()).brain;
    const models: string[] = brain ? [brain] : [];

    let lastCode = 'llm_unavailable';
    let lastMessage = 'Модель не ответила';

    for (let attempt = 0; attempt < Math.max(models.length, 1); attempt += 1) {
      const model = models[attempt];

      const result = await this.llm.json({
        schema: planProposalSchema,
        messages,
        temperature: PLAN_PROPOSAL_TEMPERATURE,
        maxTokens: PLAN_PROPOSAL_MAX_TOKENS,
        purpose: 'planner_plan',
        ...(model ? { model } : {}),
      });

      if (result.ok === true) return result.data;

      lastCode = result.code;
      lastMessage = result.message;

      if (result.code === 'llm_model_unavailable' && model) {
        const next = fallbackModel('brain', model);
        if (!models.includes(next)) {
          models.push(next);
          this.logger.warn(`План: модель ${model} недоступна — повторяю на ${next}`);
          continue;
        }
      }

      break;
    }

    // Ответы анкеты и профиль в лог не пишем (D27): только код отказа.
    this.logger.warn(`План: предложение модели не собрано code=${lastCode}`);
    throw planLlmError(lastCode, lastMessage);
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

    const [
      reviews,
      exercises,
      textbook,
      scenarios,
      drills,
      chat,
      essays,
      reading,
    ]: Array<Array<Record<string, unknown>>> = await Promise.all([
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
        // Учебниковые упражнения (D32, этап 10.2): строка — попытка целиком,
        // 2 балла в модуле `exercises` (как отработка).
        this.timeRepo.query(
          `SELECT date("created_at", 'localtime') AS "day", COUNT(*) AS "count"
           FROM "textbook_attempts"
           WHERE date("created_at", 'localtime') BETWEEN ? AND ?
           GROUP BY 1`,
          [from, to],
        ),
        // Сценарии конструктора (D32, этап 10.3): строка — попытка целиком,
        // 3 балла в модуле `exercises` (три шага с проверкой чанков моделью).
        this.timeRepo.query(
          `SELECT date("created_at", 'localtime') AS "day", COUNT(*) AS "count"
           FROM "scenario_attempts"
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
        // Чтение (этап 9): строка журнала — дочитанная глава (переход вперёд).
        // Скролл и повторное сохранение той же главы события не создают
        // (`BooksService.saveProgress`), поэтому здесь считаются ровно главы.
        this.timeRepo.query(
          `SELECT date("created_at", 'localtime') AS "day", COUNT(*) AS "count"
           FROM "reading_events"
           WHERE date("created_at", 'localtime') BETWEEN ? AND ?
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
    for (const row of textbook) {
      at(String(row.day)).textbookAttempts += Number(row.count ?? 0);
    }
    for (const row of scenarios) {
      at(String(row.day)).scenarioAttempts += Number(row.count ?? 0);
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
    for (const row of reading) {
      at(String(row.day)).readingChapters += Number(row.count ?? 0);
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
      SELECT date("created_at", 'localtime') FROM "textbook_attempts"
      UNION
      SELECT date("created_at", 'localtime') FROM "scenario_attempts"
      UNION
      SELECT date("created_at", 'localtime') FROM "drill_attempts"
      UNION
      SELECT date("created_at", 'localtime') FROM "session_messages" WHERE "role" = 'user'
      UNION
      SELECT date("created_at", 'localtime') FROM "essays"
        WHERE "status" IN ('submitted', 'reviewed') AND "word_count" > 0
      UNION
      SELECT date("created_at", 'localtime') FROM "reading_events"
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

/**
 * Цель без подсекции анкеты: то, что отдают `GET/PATCH /goal` и `stats.goal`.
 *
 * Ответы анкеты и предложение ездят своей ручкой (`GET /api/planner/plan`), а не
 * в ответе цели: у них другой потребитель (форма анкеты и карточка предложения),
 * и в «Сегодня»/«Миксе» они не нужны.
 */
function goalOf(settings: PlannerSettings): PlannerGoal {
  return { dailyIntensity: settings.dailyIntensity, mix: settings.mix };
}
