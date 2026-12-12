import { test, expect } from '@playwright/test';
import axios from 'axios';

// Устойчивость моделей LLM: каталог и его проверка в health
// (`tasks/todo/llm_chat_model_resilience.md`).
//
// Задача чинит две вещи: (1) «мёртвые» модели в выборе владельца — заменён
// `meta/muse-ember-1.1:free` (отвечал `400 Reasoning is mandatory` на наш запрос
// с `reasoning: { enabled: false }`) и сменён дефолт общения с
// `google/gemma-4-31b-it:free` (стабильно `429 temporarily rate-limited
// upstream`) на проверенный `nvidia/nemotron-3.5-super-vl:free`; (2) поведение
// шлюза при `429` (один короткий повтор → следующая модель, кулдаун 60 с). Плюс
// `GET /api/llm/health` теперь умеет пинговать модели каталога (секция `catalog`).
//
// Что здесь покрыто (стиль — чистый API через axios, браузер не нужен: у задачи
// нет UI, оба эндпоинта отдают JSON):
//   1. каталог `GET /api/settings` не содержит снятую модель и содержит её
//      замену; снятую модель нельзя вернуть обратно ни через `PATCH` (400
//      `llm_model_unknown`), ни, тем самым, выбрать в `/settings`;
//   2. секция `catalog` в `GET /api/llm/health` — это ТОТ ЖЕ каталог, что отдаёт
//      `/api/settings` (набор id совпадает), поэтому «мёртвый» вариант выбора
//      владельца виден в health, а не только по жалобе «репетитор молчит»;
//      плюс согласованность `inModels` со списком `models` и пара `ok:false` →
//      непустая `error`.
//
// Что здесь СОЗНАТЕЛЬНО не покрыто (и это не «зеленеет впустую»):
//   * «после 429 — один повтор и сразу следующая модель, первый токен ≤ ~2 с» —
//     требует живого провайдера, который отдаст 429; на стенде без ключа шлюз
//     отвечает `llm_unavailable` мгновенно, а на стенде с ключом мы не можем
//     заказать 429. Это ручной сценарий из задачи (`docs/areas/llm.md`);
//   * «модель остывает 60 с и пропускается» — то же самое: кулдаун заполняется
//     только реальным `429` от провайдера. Health пингует с `skipCooldown`,
//     поэтому его `cooling` тут — только форма поля (boolean), а не поведение;
//   * секция `catalog` отсутствует, если вызов не состоялся вообще (нет ключа /
//     пуст `LLM_MODELS` / исчерпан дневной лимит) — это штатная ветка, её
//     проверяет `llm-health.spec.ts`; здесь она обрабатывается явно, чтобы не
//     выдавать «нечего проверять» за успех.
//
// Почему не дублируем `llm-health.spec.ts` и `settings.spec.ts`: там проверены
// ФОРМА ответа health и валидация выбора моделей. Здесь — согласованность двух
// эндпоинтов между собой и отсутствие снятой модели, то есть ровно то, что
// задача поменяла и что нельзя заметить, глядя на каждый ответ по отдельности.
//
// Адреса и креды — как в `basic.spec.ts`. В окружении агента заданы http(s)_proxy,
// поэтому для localhost-API прокси отключаем явно (иначе 503 от гейтвея).
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Health пингует `LLM_MODELS` (10 с на модель) и модели каталога (3 с на модель):
// на стенде без прокси первый вызов может идти десятки секунд.
const HEALTH_TIMEOUT_MS = 80_000;

/** Модель каталога в `GET /api/settings` (`llm.catalog`). */
interface LlmCatalogModel {
  id: string;
  label: string;
  note: string;
  supportsJson: boolean;
}

/** Ответ `GET /api/settings` (нас интересует только `llm`). */
interface SettingsResponse {
  llm: { brain: string; chat: string; catalog: LlmCatalogModel[] };
}

/** Модель в `models` ответа health (`LLM_MODELS` стенда). */
interface LlmHealthModel {
  id: string;
  ok: boolean;
  ms: number;
  error?: string;
}

/** Модель каталога в `catalog` ответа health: те же поля плюс `inModels` и `cooling`. */
interface LlmHealthCatalogModel extends LlmHealthModel {
  inModels: boolean;
  cooling: boolean;
}

/** Тело `GET /api/llm/health`. */
interface LlmHealth {
  ok: boolean;
  proxyConfigured: boolean;
  models: LlmHealthModel[];
  catalog?: LlmHealthCatalogModel[];
  budget: { used: number; limit: number };
  error?: string;
}

/**
 * Проверенная модель: дефолт обеих ролей после задачи.
 *
 * Именно она проверялась живым запросом с `reasoning: { enabled: false }`
 * (ответ ~0.5–1.3 с), поэтому дефолт общения и каталог должны быть согласованы
 * на ней, а не на прежней `google/gemma-4-31b-it:free`.
 */
const VERIFIED_MODEL = 'nvidia/nemotron-3.5-super-vl:free';

/** Замена снятой модели в каталоге (отвечала 200 с `response_format`). */
const REPLACEMENT_MODEL = 'nvidia/nemotron-3.5-lightning:free';

/**
 * Модели, которые заведомо не работают с нашим запросом и убраны из каталога.
 *
 * `meta/muse-ember-1.1:free` отвечала `400 Reasoning is mandatory for this
 * endpoint and cannot be disabled` — то есть с `reasoning: { enabled: false }`
 * (шлюз всегда просит именно это) выбор владельца был «мёртвым».
 */
const REMOVED_MODELS = ['meta/muse-ember-1.1:free'] as const;

/** JWT админа: `POST /api/auth/login` → `{ access_token }`. */
async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    { ...API, timeout: HEALTH_TIMEOUT_MS },
  );
  expect(res.status, 'POST /api/auth/login должен отдавать токен').toBe(200);
  return res.data.access_token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function getSettings(token: string): Promise<SettingsResponse> {
  const res = await axios.get('/settings', {
    ...API,
    timeout: HEALTH_TIMEOUT_MS,
    headers: authHeaders(token),
  });
  expect(res.status, 'GET /api/settings').toBe(200);
  return res.data as SettingsResponse;
}

/** `GET /api/llm/health` под JWT. */
async function getHealth(token: string) {
  return axios.get<LlmHealth>('/llm/health', {
    ...API,
    timeout: HEALTH_TIMEOUT_MS,
    headers: authHeaders(token),
  });
}

test.describe('LLM каталог: снятые модели и согласованность с health (API)', () => {
  test.setTimeout(90_000);

  // ── Каталог выбора: снятая модель убрана, замена на месте ─────────
  // Живой провайдер не нужен: проверяется содержимое каталога и валидация
  // выбора, а не ответ модели.
  test('каталог не содержит снятую модель, а её замену нельзя «потерять»', async () => {
    const token = await getAdminToken();
    const settings = await getSettings(token);
    const catalog = settings.llm.catalog;

    expect(Array.isArray(catalog), 'llm.catalog приходит в GET /api/settings').toBe(true);
    expect(catalog.length, 'каталог не пуст').toBeGreaterThan(0);

    const ids = catalog.map((model) => model.id);

    // Регресс задачи: модель, несовместимая с отключёнными рассуждениями, из
    // выбора владельца убрана — иначе `/settings` снова предлагает «мёртвый» вариант.
    for (const removed of REMOVED_MODELS) {
      expect(ids, `снятая модель ${removed} не должна быть в каталоге`).not.toContain(removed);
    }

    // Замена на месте: без неё каталог стал бы короче, а не «починился».
    expect(ids, 'проверенная замена снятой модели есть в каталоге').toContain(REPLACEMENT_MODEL);

    // Дефолт обеих ролей — проверенная модель, и она умеет строгий JSON
    // (иначе роль «мозга» на ней невозможна).
    expect(ids, 'проверенный дефолт обеих ролей есть в каталоге').toContain(VERIFIED_MODEL);
    expect(
      catalog.find((model) => model.id === VERIFIED_MODEL)?.supportsJson,
      'дефолтная модель умеет response_format (её же ставим «мозгом»)',
    ).toBe(true);

    // Текущий выбор владельца — из каталога (никаких «висящих» старых id вроде gemma).
    expect(ids, 'выбранная модель общения — из каталога').toContain(settings.llm.chat);
    expect(ids, 'выбранная модель «мозга» — из каталога').toContain(settings.llm.brain);

    // ── Снятую модель нельзя вернуть обратно через API ──
    // Пытаемся записать её в обе роли: сервер обязан отказать (400
    // `llm_model_unknown`), а не «тихо сохранить» нерабочий вариант. Проверка
    // `llm_model_unknown` идёт раньше проверки JSON, поэтому роль «мозга» даёт
    // тот же код.
    for (const removed of REMOVED_MODELS) {
      for (const role of ['chat', 'brain'] as const) {
        const rejected = await axios.patch(
          '/settings',
          { llm: { [role]: removed } },
          { ...API, timeout: HEALTH_TIMEOUT_MS, headers: authHeaders(token) },
        );
        expect(
          rejected.status,
          `PATCH со снятой моделью ${removed} в роль «${role}» — 400`,
        ).toBe(400);
        expect(
          rejected.data?.code,
          `роль «${role}»: код отказа — llm_model_unknown`,
        ).toBe('llm_model_unknown');
      }
    }

    // Отклонённое не записалось: значения остались прежними (владельца не тронули).
    const after = await getSettings(token);
    expect(
      { brain: after.llm.brain, chat: after.llm.chat },
      'отклонённые значения не изменили настройки владельца',
    ).toEqual({ brain: settings.llm.brain, chat: settings.llm.chat });
  });

  // ── health проверяет ровно тот каталог, из которого выбирает владелец ──
  // Смысл секции `catalog`: «мёртвая» модель выбора должна быть видна в health.
  // Это возможно только если набор id там тот же, что в `/settings` — связь
  // между двумя эндпоинтами и есть предмет проверки.
  test('секция catalog в health совпадает с каталогом настроек', async () => {
    const token = await getAdminToken();
    const settings = await getSettings(token);
    const settingsIds = settings.llm.catalog.map((model) => model.id);

    const res = await getHealth(token);
    expect(res.status, 'GET /api/llm/health под JWT — 200').toBe(200);
    const health = res.data;

    // Каталог — необязательная секция: её нет, если вызов вообще не состоялся
    // (нет ключа, пуст `LLM_MODELS`, исчерпан дневной лимит). Это штатная ветка,
    // а не «нечего проверять»: у неё есть контракт — пустые `models` и причина.
    if (health.catalog === undefined) {
      expect(
        health.models,
        'без секции catalog список models пуст: вызов провайдера не состоялся',
      ).toEqual([]);
      expect(
        typeof health.error === 'string' && health.error.length > 0,
        'для «вызов не состоялся» обязательна человеческая причина',
      ).toBe(true);
      expect(
        health.ok,
        'при отсутствии проверки моделей health не может быть ok',
      ).toBe(false);
      return;
    }

    expect(Array.isArray(health.catalog), 'catalog — массив').toBe(true);
    expect(health.catalog.length, 'catalog не пуст').toBeGreaterThan(0);

    const healthIds = health.catalog.map((model) => model.id);

    // Один и тот же каталог: ни лишних моделей в health, ни пропущенных.
    // Сравниваем наборами (порядок в health — деталь реализации, а не контракт).
    expect(
      new Set(healthIds).size,
      'id моделей каталога в health уникальны',
    ).toBe(healthIds.length);
    expect(
      [...healthIds].sort(),
      'health проверяет ровно модели каталога `/settings` (ни больше, ни меньше)',
    ).toEqual([...settingsIds].sort());

    // Текущий выбор владельца виден в health — иначе «мёртвый» вариант снова
    // обнаруживается только по жалобе «репетитор молчит».
    expect(healthIds, 'модель общения владельца есть в проверке health').toContain(
      settings.llm.chat,
    );
    expect(healthIds, 'модель «мозга» владельца есть в проверке health').toContain(
      settings.llm.brain,
    );

    for (const entry of health.catalog) {
      // Форма записи: те же поля, что у `models`, плюс два флага.
      expect(typeof entry.ok, `catalog/${entry.id}: ok — boolean`).toBe('boolean');
      expect(typeof entry.ms, `catalog/${entry.id}: ms — число`).toBe('number');
      expect(entry.ms, `catalog/${entry.id}: ms не отрицательное`).toBeGreaterThanOrEqual(0);
      expect(typeof entry.inModels, `catalog/${entry.id}: inModels — boolean`).toBe('boolean');
      // `cooling` — состояние кулдауна после 429. Здесь проверяется только форма:
      // заполняется он реальным трафиком (health пингует с `skipCooldown`), а
      // «остывание» без живого провайдера не воспроизвести.
      expect(typeof entry.cooling, `catalog/${entry.id}: cooling — boolean`).toBe('boolean');

      // Отказ всегда объяснён: пустая `error` у `ok:false` — регресс контракта.
      if (entry.ok === false) {
        expect(
          typeof entry.error === 'string' && entry.error.length > 0,
          `catalog/${entry.id}: при ok:false есть причина отказа`,
        ).toBe(true);
      } else {
        expect(entry.error, `catalog/${entry.id}: при ok:true причины отказа нет`).toBeUndefined();
      }

      // `inModels` — «есть ли модель в `LLM_MODELS` стенда». Если она уже
      // пинговалась в `models`, результат обязан быть один и тот же: расхождение
      // означало бы, что два списка проверяются по-разному.
      const fromModels = health.models.find((model) => model.id === entry.id);
      if (fromModels) {
        expect(entry.inModels, `${entry.id}: модель есть в models → inModels:true`).toBe(true);
        expect(entry.ok, `${entry.id}: статус совпадает в catalog и models`).toBe(fromModels.ok);
      }
    }

    // Обратная согласованность: если модель из каталога попала в `models`,
    // её `inModels` не может быть false (иначе выбор владельца выглядит «вне LLM_MODELS»).
    for (const model of health.models) {
      if (!settingsIds.includes(model.id)) continue;
      const entry = health.catalog.find((item) => item.id === model.id);
      expect(entry, `${model.id}: модель из models есть в catalog`).toBeTruthy();
      expect(entry!.inModels, `${model.id}: есть в models → inModels:true`).toBe(true);
    }

    // Порядок пинга каталога соблюдён: проверяется каждая модель (длина совпала
    // с каталогом), а не только первая успешная.
    expect(health.catalog.length, 'проверены все модели каталога, а не до первого успеха').toBe(
      settingsIds.length,
    );
  });
});
