import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  DEFAULT_BRAIN_MODEL,
  DEFAULT_CHAT_MODEL,
  LLM_CATALOG,
  catalogModel,
  type LlmCatalogModel,
} from '../llm/llm-catalog';
import { isFreeModel } from '../llm/llm.config';
import { SettingEntity } from './entities/setting.entity';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { PLANNER_MIX_MODULES, type PlannerMixModule } from '../planner/planner.intensity';
import { normalizeTtsSpeed, TTS_SPEED_DEFAULT } from '../speech/tts.validation';
import {
  STOP_WORDS_DEFAULT,
  normalizeStopWords,
} from '../speech/stop-words.validation';
import {
  PLAN_DAILY_INTENSITY_MAX,
  PLAN_DAILY_INTENSITY_MIN,
  PLAN_MIX_TOTAL,
  emptyPlannerPlan,
  isPlanDate,
  isPlanKind,
  isPlanTargetLevel,
  readPlanMinutes,
  readPlanSkills,
  readProposal,
  type PlannerPlan,
} from '../planner/planner.plan';

/** Настройки повторения карточек. */
export interface CardsSettings {
  /** Сколько новых карточек можно взять за календарный день. */
  newPerDay: number;
  /**
   * Сколько продуктивных карточек («своими словами», D26) можно оценить за
   * календарный день сервера. `0` — продукция выключена.
   *
   * Зачем лимит: каждый продуктивный ответ — это вызов модели, а бесплатная
   * модель одна на весь день (включая занятия и разбор ошибок). Лимит держит
   * сессию повторения короткой и не даёт одному вечеру съесть дневную квоту.
   */
  productionPerDay: number;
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

/**
 * Цель «Плана» — секция `planner` (этап 8.1, `docs/areas/planner.md`).
 *
 * `dailyIntensity` — сколько баллов интенсивности владелец хочет набирать за
 * день; `0` — «цель не задана» (это же значение по умолчанию). Почему не
 * секунды: баллы — та метрика, которую видно на недельном графике (веса — в
 * `planner/planner.intensity.ts`), и «30 минут» карточек и «30 минут» сочинения
 * в минутах равны, а по усилию — нет.
 *
 * `mix` — желаемые доли пяти разделов (проценты, целые 0..100): в сумме либо
 * `0` («микс не задан», дефолт), либо `100`. Промежуточные суммы запрещены: цель
 * «карточки 40 %» без остального — это не микс, а обрывок, и считать доли было
 * бы не от чего.
 *
 * `plan` — анкета «зачем вы учите язык» и последнее предложение модели (этап
 * 8.2, `docs/areas/planner.md`): режим, `targetLevel`, срок, минуты в день,
 * приоритеты навыков (`skills`, шкала 0..10) и `proposed`. Живёт подсекцией
 * `planner`, а не отдельной таблицей:
 * владелец один, анкета — его настройки. Правит её только
 * `PATCH /api/planner/plan` (у неё своя валидация), `PATCH /api/settings` — нет.
 */
export interface PlannerSettings {
  dailyIntensity: number;
  mix: Record<PlannerMixModule, number>;
  plan: PlannerPlan;
}

/** Модели LLM, выбранные владельцем (раздел `llm`).
 *
 * `brain` — «мозг программы»: разбор ошибок и извлечение лексики (дистилляция
 * зовёт её с `response_format`, поэтому у модели обязателен `supportsJson`).
 * `chat` — модель для общения и заданий (занятия с репетитором). Две настройки
 * независимы: разбор можно держать на самой сильной модели, а разговор — на той,
 * что отвечает быстрее. Значения — id из каталога (`llm-catalog.ts`), чужих id
 * здесь быть не может: `fromRows` заменяет их дефолтом.
 */
export interface LlmSettings {
  brain: string;
  chat: string;
}

/**
 * Настройки голоса (секция `speech`, задачи 12.2 и 12.3, D24).
 *
 * `ttsSpeed` — скорость озвучки ответов репетитора: 0.7..1.3 с шагом 0.05,
 * дефолт 1.0. Значение общее для устройств (живёт в БД, а не в браузере) и
 * уезжает в `POST /api/speech/tts` как `speed`; Piper получает `--length-scale
 * = 1 / speed`.
 *
 * `stopWords` — фразы, по которым голосовой режим завершает реплику
 * (≤20 фраз, каждая ≤40 символов; дефолт — 8 русских/английских). Пустой
 * список валиден: «стоп-слов нет, только тап».
 */
export interface SpeechSettings {
  ttsSpeed: number;
  stopWords: string[];
}

/** Все настройки приложения. */
export interface AppSettings {
  cards: CardsSettings;
  chat: ChatSettings;
  drills: DrillSettings;
  llm: LlmSettings;
  planner: PlannerSettings;
  speech: SpeechSettings;
}

/**
 * Ответ `GET/PATCH /api/settings`: те же настройки плюс **каталог** моделей.
 *
 * Каталог отдаётся только на чтение — во фронтенде его копии нет: селектор
 * моделей строится из этого списка. `PATCH` его игнорирует (`whitelist` в
 * `ValidationPipe` не пропустит лишние поля).
 */
export interface SettingsResponse extends Omit<AppSettings, 'llm'> {
  llm: LlmSettings & { catalog: LlmCatalogModel[] };
}

/** Границы дневного лимита новых карточек. */
export const NEW_PER_DAY_MIN = 1;
export const NEW_PER_DAY_MAX = 200;

/**
 * Границы дневного лимита продуктивных карточек: 0..50.
 *
 * Ноль здесь осмыслен (в отличие от `newPerDay`): это «продукцию выключить» —
 * режим без модели, когда владелец экономит квоту или модель недоступна. Больше
 * 50 продуктивных ответов за день — уже не сессия повторения, а бесконечный
 * грейдинг на бесплатной модели.
 */
export const PRODUCTION_PER_DAY_MIN = 0;
export const PRODUCTION_PER_DAY_MAX = 50;

/**
 * Границы дневной цели по интенсивности (секция `planner`): 0..500 баллов.
 *
 * Ноль осмыслен — это «цель не задана» (дефолт): экран «План» тогда показывает
 * факт без процентов. 500 — потолок «правдоподобного дня»: даже плотная сессия
 * повторений с продукцией и сочинением на 200 слов даёт около 80–120 баллов,
 * поэтому 500 сверху — это не запрет, а защита от опечатки.
 */
export const PLANNER_DAILY_INTENSITY_MIN = PLAN_DAILY_INTENSITY_MIN;
export const PLANNER_DAILY_INTENSITY_MAX = PLAN_DAILY_INTENSITY_MAX;

/** Сумма микса, когда он задан; `0` — «микс не задан». */
export const PLANNER_MIX_TOTAL = PLAN_MIX_TOTAL;

/**
 * Значения по умолчанию: 10 новых карточек в день, 5 продуктивных повторов
 * (с запасом на бесплатную квоту), разбор в чате включён,
 * «мозг» и общение — Nemotron 3.5 Super: единственная модель, проверенная
 * с отключёнными рассуждениями и быстрым ответом (см. `llm-catalog.ts`).
 */
/** Микс «не задан»: все доли нули (сумма 0 — допустимое состояние). */
function emptyPlannerMix(): Record<PlannerMixModule, number> {
  return { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 };
}

export const DEFAULT_SETTINGS: AppSettings = {
  cards: { newPerDay: 10, productionPerDay: 5 },
  chat: { coaching: true },
  drills: { last: {} },
  llm: { brain: DEFAULT_BRAIN_MODEL, chat: DEFAULT_CHAT_MODEL },
  // Цель «Плана» по умолчанию не задана: продукт не навязывает план, пока
  // владелец сам его не поставит. Анкета «зачем учу язык» пустая (`kind: null`),
  // предложения модели нет — и строки о цели в промпте репетитора тоже нет.
  planner: { dailyIntensity: 0, mix: emptyPlannerMix(), plan: emptyPlannerPlan() },
  // Голос: обычный темп Piper (`--length-scale 1`) и дефолтные стоп-слова
  // голосового режима.
  speech: {
    ttsSpeed: TTS_SPEED_DEFAULT,
    stopWords: [...STOP_WORDS_DEFAULT],
  },
};

/** Настройки + каталог моделей — ответ API (`GET`/`PATCH /api/settings`). */
export function settingsResponse(settings: AppSettings): SettingsResponse {
  return { ...settings, llm: { ...settings.llm, catalog: LLM_CATALOG } };
}

/** Часовой пояс «сегодня» — тот же, что на экранах (`utils/datetime.ts`). */
const TIME_ZONE = 'Europe/Moscow';

/** Сегодняшняя дата `YYYY-MM-DD` по Москве — сравнивать «отрабатывали сегодня?». */
export function todayDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);
}

/**
 * Пользовательские настройки (`settings`).
 *
 * Хранятся как пары «раздел → JSON»: `cards` → `{ newPerDay, productionPerDay }`,
 * `chat` → `{ coaching }`, `llm` → `{ brain, chat }`, `drills` → `{ last }`,
 * `planner` → `{ dailyIntensity, mix, plan }`. Чтение всегда
 * возвращает полный корректный объект: неизвестные разделы игнорируются, битое
 * или выходящее за границы значение заменяется дефолтом. Так ручная правка БД
 * не может «сломать» ни экран повторения, ни занятие — она просто вернёт
 * настройку к норме (а `llm` ещё и к модели из каталога).
 *
 * Запись принимает только известные ключи (DTO + `whitelist` в ValidationPipe),
 * значения валидируются теми же границами, что и при чтении. Исключение —
 * `llm`: там проверка строже (каталог, `:free`, JSON у «мозга»), потому что
 * неверная модель — это отказ шлюза на каждом занятии, а не «чужое число».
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

  /** Цель «Плана»: дневная интенсивность и доли разделов (секция `planner`). */
  async getPlanner(): Promise<PlannerSettings> {
    const settings = await this.get();
    return settings.planner;
  }

  /**
   * Сохраняет цель «Плана» (секция `planner` целиком: цель, микс и анкета).
   *
   * Отдельный путь, а не `update(dto)`: цель и анкету правят ручки
   * `PATCH /api/planner/goal` и `PATCH /api/planner/plan`, у них свои валидации
   * (сумма микса, срок в будущем, ступень только при «поднять уровень»), и они
   * не должны проходить через DTO общих настроек. Значение приходит уже
   * проверенным (`PlannerService`).
   */
  async savePlanner(next: PlannerSettings): Promise<PlannerSettings> {
    const rows = await this.settingsRepo.find();
    await this.writeSection('planner', next, rows.find((row) => row.key === 'planner'));
    return next;
  }

  /**
   * Выбранные модели (короткий путь для чата и дистилляции).
   *
   * Значение уже проверено при чтении: чужая/платная/снятая модель в БД
   * превращается в дефолт каталога, поэтому вызывающему коду не нужно
   * разбираться с мусором — он просто передаёт `model` в шлюз.
   */
  async getLlm(): Promise<LlmSettings> {
    const settings = await this.get();
    return settings.llm;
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

    // Модели проверяются до записи: чужой id (400), платная модель
    // (`llm_paid_model_forbidden`, как у шлюза) и модель без JSON в роли «мозга».
    const llmPatch = this.pickLlm(dto);
    this.assertLlmModels(llmPatch, current.llm);

    const next: AppSettings = {
      cards: { ...current.cards, ...this.pickCards(dto) },
      // `drills` клиентом не правится (это отметки сервера) — сохраняем как было.
      chat: { ...current.chat, ...this.pickChat(dto) },
      drills: current.drills,
      llm: { ...current.llm, ...llmPatch },
      // `planner` тоже не правится через `PATCH /api/settings`: у цели и анкеты
      // свои ручки (`PATCH /api/planner/goal`, `PATCH /api/planner/plan`) со
      // своими проверками (сумма микса, срок в будущем).
      planner: current.planner,
      // `speech` — скорость озвучки: общий для устройств параметр голоса.
      speech: { ...current.speech, ...this.pickSpeech(dto) },
    };

    if (dto.cards) {
      await this.writeSection('cards', next.cards, rows.find((row) => row.key === 'cards'));
    }
    if (dto.chat) {
      await this.writeSection('chat', next.chat, rows.find((row) => row.key === 'chat'));
    }
    if (dto.llm) {
      await this.writeSection('llm', next.llm, rows.find((row) => row.key === 'llm'));
    }
    if (dto.speech) {
      await this.writeSection('speech', next.speech, rows.find((row) => row.key === 'speech'));
    }

    return next;
  }

  // ───────────────────────── helpers ─────────────────────────

  /** Только присланные поля раздела `cards` (без `undefined`). */
  private pickCards(dto: UpdateSettingsDto): Partial<CardsSettings> {
    const patch: Partial<CardsSettings> = {};
    if (dto.cards?.newPerDay !== undefined) patch.newPerDay = dto.cards.newPerDay;
    if (dto.cards?.productionPerDay !== undefined) {
      patch.productionPerDay = dto.cards.productionPerDay;
    }
    return patch;
  }

  /** Только присланные поля раздела `chat` (без `undefined`). */
  private pickChat(dto: UpdateSettingsDto): Partial<ChatSettings> {
    const patch: Partial<ChatSettings> = {};
    if (dto.chat?.coaching !== undefined) patch.coaching = dto.chat.coaching;
    return patch;
  }

  /** Только присланные поля раздела `speech` (без `undefined`). */
  private pickSpeech(dto: UpdateSettingsDto): Partial<SpeechSettings> {
    const patch: Partial<SpeechSettings> = {};
    if (dto.speech?.ttsSpeed !== undefined) patch.ttsSpeed = dto.speech.ttsSpeed;
    if (dto.speech?.stopWords !== undefined) {
      patch.stopWords = normalizeStopWords(dto.speech.stopWords);
    }
    return patch;
  }

  /** Только присланные поля раздела `llm` (без `undefined`). */
  private pickLlm(dto: UpdateSettingsDto): Partial<LlmSettings> {
    const patch: Partial<LlmSettings> = {};
    const brain = dto.llm?.brain?.trim();
    const chat = dto.llm?.chat?.trim();
    if (brain) patch.brain = brain;
    if (chat) patch.chat = chat;
    return patch;
  }

  /**
   * Проверка выбранных моделей перед записью.
   *
   * Порядок проверок — от «самое понятное» к «самое частное»: платная модель
   * отсекается тем же кодом, что и в шлюзе (`llm_paid_model_forbidden`, вторым
   * рубежом он остаётся и там), затем «нет в каталоге» (400 — выбрать нечего),
   * затем «модель без строгого JSON не может быть мозгом».
   */
  private assertLlmModels(patch: Partial<LlmSettings>, current: LlmSettings): void {
    for (const role of ['brain', 'chat'] as const) {
      const id = patch[role];
      if (!id || id === current[role]) continue;

      if (!isFreeModel(id)) {
        throw new ForbiddenException({
          statusCode: 403,
          code: 'llm_paid_model_forbidden',
          message: `Модель ${id} не бесплатная: разрешены только бесплатные модели каталога`,
        });
      }

      const model = catalogModel(id);
      if (!model) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'llm_model_unknown',
          message: `Модели ${id} нет в каталоге — выберите одну из списка`,
        });
      }

      if (role === 'brain' && !model.supportsJson) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'llm_model_no_json',
          message: `Модель ${model.label} не умеет строгий JSON — её нельзя поставить основной`,
        });
      }
    }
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
      cards: this.readCards(byKey.get('cards')),
      chat: {
        coaching: this.readCoaching(byKey.get('chat')),
      },
      drills: {
        last: this.readDrillLast(byKey.get('drills')),
      },
      llm: this.readLlm(byKey.get('llm')),
      planner: this.readPlanner(byKey.get('planner')),
      speech: this.readSpeech(byKey.get('speech')),
    };
  }

  /**
   * Раздел `speech`: битое/вне границ значение читается дефолтом (1.0 для
   * скорости, дефолтный список для стоп-слов), как и остальные секции — ручная
   * правка БД не должна ломать ни озвучку, ни голосовой режим.
   */
  private readSpeech(row: SettingEntity | undefined): SpeechSettings {
    const fallback: SpeechSettings = {
      ttsSpeed: DEFAULT_SETTINGS.speech.ttsSpeed,
      stopWords: [...DEFAULT_SETTINGS.speech.stopWords],
    };
    if (!row) return fallback;
    const parsed = this.parseSection(row, 'speech');
    if (parsed === undefined) return fallback;
    const section = (parsed ?? {}) as Partial<SpeechSettings>;
    return {
      ttsSpeed: normalizeTtsSpeed(section.ttsSpeed, fallback.ttsSpeed),
      stopWords: normalizeStopWords(section.stopWords, fallback.stopWords),
    };
  }

  /**
   * Раздел `planner`: цель по интенсивности и доли разделов.
   *
   * Битое значение читается дефолтом («цель не задана»), как и остальные
   * секции: ручная правка БД не должна ломать экран «План». Микс с суммой, не
   * равной 0 или 100, — тоже дефолт: доли, которые не складываются в целое,
   * в прогресс-полосах выглядели бы случайными числами.
   */
  private readPlanner(row: SettingEntity | undefined): PlannerSettings {
    const fallback: PlannerSettings = {
      dailyIntensity: DEFAULT_SETTINGS.planner.dailyIntensity,
      mix: emptyPlannerMix(),
      plan: emptyPlannerPlan(),
    };
    if (!row) return fallback;

    const parsed = this.parseSection(row, 'planner');
    if (parsed === undefined) return fallback;

    const section = (parsed ?? {}) as Partial<PlannerSettings>;
    const dailyIntensity = readInt(
      section.dailyIntensity,
      PLANNER_DAILY_INTENSITY_MIN,
      PLANNER_DAILY_INTENSITY_MAX,
      fallback.dailyIntensity,
    );

    const rawMix = (section.mix ?? {}) as Record<string, unknown>;
    const mix = emptyPlannerMix();
    for (const module of PLANNER_MIX_MODULES) {
      mix[module] = readInt(rawMix[module], 0, 100, 0);
    }
    const sum = PLANNER_MIX_MODULES.reduce((total, module) => total + mix[module], 0);

    return {
      dailyIntensity,
      mix: sum === 0 || sum === PLANNER_MIX_TOTAL ? mix : emptyPlannerMix(),
      plan: this.readPlan(section.plan),
    };
  }

  /**
   * Подсекция `planner.plan` — анкета «зачем вы учите язык» и предложение.
   *
   * Битое значение читается дефолтом (`kind: null`, нулевые `skills`,
   * `proposed: null`), как и остальные секции: ручная правка БД не должна
   * ломать ни экран «План», ни промпт репетитора. Каждое поле проверяется своей
   * формой: режим — из списка, приоритеты — целые `0..10` (битое/вне границ →
   * нули, старый `focus` не читается вовсе), ступень — из `CEFR_LADDER` и только
   * при «поднять уровень», срок — настоящая дата, минуты — целое 5..480,
   * предложение — контракт `PATCH /goal` (0..500, микс 0/100).
   */
  private readPlan(value: unknown): PlannerPlan {
    const plan = emptyPlannerPlan();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return plan;

    const raw = value as Record<string, unknown>;
    plan.kind = isPlanKind(raw.kind) ? raw.kind : null;
    plan.skills = readPlanSkills(raw.skills);

    if (plan.kind === 'level_up' && isPlanTargetLevel(raw.targetLevel)) {
      plan.targetLevel = raw.targetLevel;
    }
    if (isPlanDate(raw.deadline)) plan.deadline = String(raw.deadline).trim();

    const minutes = readPlanMinutes(raw.minutesPerDay);
    if (minutes !== null) plan.minutesPerDay = minutes;

    plan.proposed = readProposal(raw.proposed);
    return plan;
  }

  /**
   * Раздел `llm`: только модели каталога.
   *
   * Чужой id (модель убрали из каталога), платная модель и «мозг» без строгого
   * JSON читаются как дефолт: после обновления каталога старые значения не
   * должны ломать ни занятия, ни разбор ошибок.
   */
  private readLlm(row: SettingEntity | undefined): LlmSettings {
    const fallback: LlmSettings = { ...DEFAULT_SETTINGS.llm };
    if (!row) return fallback;

    const parsed = this.parseSection(row, 'llm');
    if (parsed === undefined) return fallback;

    const section = parsed as Partial<LlmSettings> | null;
    return {
      brain: this.readLlmModel(section?.brain, 'brain'),
      chat: this.readLlmModel(section?.chat, 'chat'),
    };
  }

  /** Одна модель из значения настройки: каталог + (для `brain`) поддержка JSON. */
  private readLlmModel(value: unknown, role: keyof LlmSettings): string {
    const model = catalogModel(value);
    if (!model) return DEFAULT_SETTINGS.llm[role];
    if (role === 'brain' && !model.supportsJson) return DEFAULT_SETTINGS.llm[role];
    return model.id;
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

  /**
   * Раздел `cards`: оба дневных лимита из одной строки настроек.
   *
   * Битое значение (не JSON, не целое, вне границ) читается дефолтом — ручная
   * правка БД не должна «ломать» ни экран повторения, ни лимит продукции.
   */
  private readCards(row: SettingEntity | undefined): CardsSettings {
    const fallback: CardsSettings = { ...DEFAULT_SETTINGS.cards };
    if (!row) return fallback;

    const parsed = this.parseSection(row, 'cards');
    if (parsed === undefined) return fallback;

    const section = (parsed ?? {}) as Partial<CardsSettings>;
    return {
      newPerDay: readInt(section.newPerDay, NEW_PER_DAY_MIN, NEW_PER_DAY_MAX, fallback.newPerDay),
      productionPerDay: readInt(
        section.productionPerDay,
        PRODUCTION_PER_DAY_MIN,
        PRODUCTION_PER_DAY_MAX,
        fallback.productionPerDay,
      ),
    };
  }
}

/**
 * Целое из значения настройки в границах `[min, max]`; иначе — `fallback`.
 *
 * Не `Number(value)` напрямую: `Number(null)` и `Number('')` дают `0`, и битая
 * настройка молча превращалась бы в «ноль в день» вместо дефолта. Принимаем
 * только числа и непустые строки с числом.
 */
function readInt(value: unknown, min: number, max: number, fallback: number): number {
  const usable =
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && value.trim() !== '');

  if (!usable) return fallback;

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}
