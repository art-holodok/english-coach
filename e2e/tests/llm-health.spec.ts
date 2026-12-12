import { test, expect } from '@playwright/test';
import axios from 'axios';

// Шлюз к LLM: `GET /api/llm/health` (`tasks/todo/llm_gateway.md`).
//
// Стиль — чистый API (axios к backend), браузер не нужен: у задачи нет UI,
// эндпоинт отдаёт JSON. Спека сознательно НЕ требует живого провайдера:
// на локальном стенде `OPENROUTER_API_KEY`/`LLM_PROXY_URL` пусты (или нет VPN),
// поэтому health штатно отвечает `ok:false`. Проверяем то, что детерминировано
// на любом стенде:
//   * закрытость без JWT (401) и с мусорным токеном, без утечки деталей;
//   * 200 под JWT и форму ответа: `ok`, `proxyConfigured`, `models[].{id,ok,ms,error?}`,
//     `budget.{used,limit}`, согласованность `ok` со списком моделей, только `:free`;
//   * кэш на 60 с: два подряд вызова возвращают ОДНО тело, второй — без пинга;
//   * ключ провайдера (`sk-or-…`) не попадает в тело ответа ни в каком виде —
//     проверяем именно ЗНАЧЕНИЕ секрета, а не упоминание имени env-переменной.
//
// Адреса и креды — как в basic.spec.ts. В окружении агента заданы http(s)_proxy,
// поэтому для localhost-API прокси отключаем явно (иначе 503 от гейтвея).
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

// Health пингует модели с таймаутом 10 с на каждую (до 3 моделей из `LLM_MODELS`):
// на стенде без прокси первый вызов может идти до ~30 с — базовый лимит спеки
// (30 с) тут в притык, поэтому поднимаем его для всей группы.
const HEALTH_TIMEOUT_MS = 80_000;

/** Модель в ответе health. */
interface LlmHealthModel {
  id: string;
  ok: boolean;
  ms: number;
  error?: string;
}

/** Модель каталога в ответе health: те же поля плюс признак «есть в LLM_MODELS» и кулдаун. */
interface LlmHealthCatalogModel extends LlmHealthModel {
  inModels: boolean;
  cooling: boolean;
}

/** Тело `GET /api/llm/health`. */
interface LlmHealth {
  ok: boolean;
  proxyConfigured: boolean;
  models: LlmHealthModel[];
  /**
   * Модели каталога `settings` — проверяются коротким пингом (3 с на модель).
   * Необязательное поле: его нет, когда вызов вообще не состоялся (нет ключа,
   * пуст `LLM_MODELS`, исчерпан лимит).
   */
  catalog?: LlmHealthCatalogModel[];
  budget: { used: number; limit: number };
  error?: string;
}

/**
 * Секрет в теле ответа — это значение, а не имя переменной окружения.
 *
 * Имя `OPENROUTER_API_KEY` в тексте ошибки (`OPENROUTER_API_KEY не задан`) —
 * не утечка: оно документировано (`docs/areas/env-vars.md`) и ничего не
 * раскрывает. Поэтому шаблоны ниже ищут либо сам ключ (`sk-or-…` / `sk-…`),
 * либо пару «имя поля + длинное значение, похожее на токен», и никогда —
 * голое упоминание `api_key`/`authorization` в произвольном тексте.
 */
const LEAK_PATTERNS: Array<{ name: string; re: RegExp }> = [
  // Ключ OpenRouter: `sk-or-v1-…`.
  { name: 'ключ openrouter (sk-or-…)', re: /sk-or-[A-Za-z0-9._-]{4,}/i },
  // Любой ключ провайдера вида `sk-…` (`sk-proj-…`, `sk-ant-…`). `\b` важен:
  // без него шаблон ловил бы `deepseek-…`/`mask-…` внутри id моделей.
  { name: 'ключ вида sk-…', re: /\bsk-[A-Za-z0-9._-]{6,}/ },
  // «Имя поля + значение»: `apiKey=…`, `api_key: …`, `Authorization: Bearer …`,
  // `{"access_token": "…"}`. Значение — не короче 16 символов И с цифрой,
  // иначе под шаблон попадали бы обычные слова (`invalid_request_error`,
  // «API key is not set») и это был бы тот же слишком широкий матч.
  {
    name: 'поле ключа/авторизации со значением',
    re: new RegExp(
      `\\b(?:api[ _-]?key|apikey|authorization|bearer|access[ _-]?token)\\b["']?\\s*[:=]?\\s*["']?` +
        '(?=[A-Za-z0-9._~+/\\/-]*[0-9])[A-Za-z0-9._~+/\\/-]{16,}',
      'i',
    ),
  },
  // JSON-поле с ключом и непустым значением: `"apiKey": "…"`.
  {
    name: 'json-поле секрета',
    re: /"(?:api[ _-]?key|apikey|authorization|bearer|access[ _-]?token)"\s*:\s*"[^"]{8,}"/i,
  },
];

/**
 * Проверяет, что в тексте нет секретов провайдера.
 *
 * Падает со списком сработавших шаблонов (а не с одной регуляркой), чтобы
 * причина была видна прямо в отчёте Playwright.
 */
function expectNoSecretLeak(text: string, where: string): void {
  const found = LEAK_PATTERNS.filter(({ re }) => re.test(text)).map(({ name }) => name);
  expect(found, `похоже на утечку секрета (${where}): ${found.join('; ')}`).toEqual([]);
}

/** JWT админа: `POST /api/auth/login` → `{ access_token }`. */
async function getAdminToken(): Promise<string> {
  const res = await axios.post(
    '/auth/login',
    { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
    { ...API, timeout: HEALTH_TIMEOUT_MS },
  );
  expect(res.status).toBe(200);
  expect(typeof res.data?.access_token).toBe('string');
  return res.data.access_token as string;
}

/** `GET /api/llm/health` под JWT (JSON-ответ). */
async function getHealth(token: string) {
  return axios.get<LlmHealth>('/llm/health', {
    ...API,
    timeout: HEALTH_TIMEOUT_MS,
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** `GET /api/llm/health` под JWT, но сырым текстом — для проверок на утечки. */
async function getHealthRaw(token: string) {
  return axios.get<string>('/llm/health', {
    baseURL: API_URL,
    proxy: false,
    validateStatus: () => true,
    timeout: HEALTH_TIMEOUT_MS,
    responseType: 'text',
    headers: { Authorization: `Bearer ${token}` },
    transformResponse: [(data: unknown) => data],
  });
}

test.describe('LLM gateway health (API)', () => {
  test.setTimeout(90_000);

  // ── Без JWT — 401 и никаких подробностей ──────────────────────────
  test('should require JWT for llm health', async () => {
    const res = await axios.get('/llm/health', { ...API, timeout: HEALTH_TIMEOUT_MS });

    expect(res.status).toBe(401);

    // Анонимно не раскрываем ни список моделей, ни бюджет: ручка тратит квоту
    // провайдера и показывает, что настроено на сервере.
    expect(res.data).not.toHaveProperty('models');
    expect(res.data).not.toHaveProperty('budget');

    const body = JSON.stringify(res.data ?? '');
    expectNoSecretLeak(body, 'тело 401');
    expect(body).not.toMatch(/:free/i);
  });

  // ── Мусорный токен — тоже 401 (не 500) ────────────────────────────
  test('should reject llm health with invalid token', async () => {
    const res = await axios.get('/llm/health', {
      ...API,
      timeout: HEALTH_TIMEOUT_MS,
      headers: { Authorization: 'Bearer not-a-jwt' },
    });

    expect(res.status).toBe(401);
    expectNoSecretLeak(JSON.stringify(res.data ?? ''), 'тело 401 (мусорный токен)');
  });

  // ── 200 под JWT: форма ответа ─────────────────────────────────────
  // Живой провайдер здесь не нужен: проверяются инварианты контракта,
  // одинаковые и при `ok:true` (стенд с прокси), и при `ok:false` (локально).
  test('should return health response with expected shape', async () => {
    const token = await getAdminToken();
    const res = await getHealth(token);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);

    const data = res.data;

    // Верхний уровень.
    expect(typeof data.ok).toBe('boolean');
    expect(typeof data.proxyConfigured).toBe('boolean');
    expect(Array.isArray(data.models)).toBe(true);

    // Бюджет: две неотрицательные целые величины (limit=0 — лимит выключен).
    expect(data.budget).toBeTruthy();
    expect(Number.isInteger(data.budget.used)).toBe(true);
    expect(Number.isInteger(data.budget.limit)).toBe(true);
    expect(data.budget.used).toBeGreaterThanOrEqual(0);
    expect(data.budget.limit).toBeGreaterThanOrEqual(0);

    // Модели: перебор `LLM_MODELS` в порядке приоритета, только бесплатные.
    for (const model of data.models) {
      expect(typeof model.id).toBe('string');
      expect(model.id.length).toBeGreaterThan(0);
      // Разрешены только `:free` — платная модель в списке означала бы
      // регресс `isFreeModel`/`LLM_MODELS`.
      expect(model.id.endsWith(':free')).toBe(true);

      expect(typeof model.ok).toBe('boolean');
      expect(typeof model.ms).toBe('number');
      expect(model.ms).toBeGreaterThanOrEqual(0);

      if (model.ok === false) {
        // Причина отказа — понятная строка (код/статус провайдера), не пустая
        // и без ключа. Стектрейсов и `undefined` тут быть не может.
        expect(typeof model.error).toBe('string');
        expect(model.error?.length ?? 0).toBeGreaterThan(0);
        expectNoSecretLeak(model.error ?? '', `error модели ${model.id}`);
      } else {
        // Успешный пинг — без поля ошибки.
        expect(model.error).toBeUndefined();
      }
    }

    // `ok` — «хотя бы одна модель ответила» (истина ровно тогда же).
    expect(data.ok).toBe(data.models.some((model) => model.ok));

    // Каталог `settings` (необязательное поле): те же инварианты плюс `inModels`
    // и `cooling`. Нужен, чтобы «мёртвая» модель выбора на `/settings` была
    // видна в health, а не только по жалобе «репетитор молчит».
    if (data.catalog !== undefined) {
      expect(Array.isArray(data.catalog)).toBe(true);
      expect(data.catalog.length).toBeGreaterThan(0);

      for (const model of data.catalog) {
        expect(typeof model.id).toBe('string');
        expect(model.id.endsWith(':free'), `каталог: ${model.id} должен быть бесплатным`).toBe(true);
        expect(typeof model.ok).toBe('boolean');
        expect(typeof model.ms).toBe('number');
        expect(model.ms).toBeGreaterThanOrEqual(0);
        expect(typeof model.inModels).toBe('boolean');
        expect(typeof model.cooling).toBe('boolean');

        if (model.ok === false) {
          expect(typeof model.error).toBe('string');
          expect(model.error?.length ?? 0).toBeGreaterThan(0);
          expectNoSecretLeak(model.error ?? '', `error модели каталога ${model.id}`);
        } else {
          expect(model.error).toBeUndefined();
        }

        // Модель из `LLM_MODELS` одновременно видна в `models` — расхождений быть не должно.
        if (model.inModels) {
          const fromModels = data.models.find((entry) => entry.id === model.id);
          if (fromModels) expect(model.ok).toBe(fromModels.ok);
        }
      }
    }

    // Пустой список — только ветка «вызов не состоялся» (нет ключа / пуст
    // LLM_MODELS / исчерпан лимит): тогда обязательна человеческая причина.
    if (data.models.length === 0) {
      expect(typeof data.error).toBe('string');
      expect(data.error?.length ?? 0).toBeGreaterThan(0);
      expectNoSecretLeak(data.error ?? '', 'error верхнего уровня');
    }

    // Проверка лимита идёт ДО пинга: раз модели пинговались, бюджет не выбран.
    if (data.models.length > 0 && data.budget.limit > 0) {
      expect(data.budget.used).toBeLessThan(data.budget.limit);
    }
  });

  // ── Кэш 60 с: повторный health не пингует провайдера ──────────────
  test('should serve repeated health calls from cache', async () => {
    const token = await getAdminToken();

    const firstStartedAt = Date.now();
    const first = await getHealth(token);
    const firstMs = Date.now() - firstStartedAt;

    const secondStartedAt = Date.now();
    const second = await getHealth(token);
    const secondMs = Date.now() - secondStartedAt;

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    // Кэш отдаёт тот же промис, поэтому тело совпадает ПОЛНОСТЬЮ — включая
    // `ms` каждой модели и `budget.used`. Если бы второй вызов пинговал заново,
    // эти значения почти наверняка разъехались бы.
    expect(second.data).toEqual(first.data);

    // Повторный health дешёвый: ни сети до провайдера, ни расхода дневного лимита.
    expect(secondMs).toBeLessThan(2_000);

    // Если первый вызов реально ходил к провайдеру — второй обязан быть заметно
    // быстрее. На стенде без ключа/прокси первый тоже мгновенный, поэтому
    // сравнение условное: спека не должна падать от «слишком быстрого» стенда.
    if (firstMs > 1_000) {
      expect(secondMs).toBeLessThan(firstMs / 2);
    }
  });

  // ── Ключ провайдера не утекает в тело ответа ─────────────────────
  test('should not leak provider key in health response body', async () => {
    const token = await getAdminToken();
    const res = await getHealthRaw(token);

    expect(res.status).toBe(200);
    expect(typeof res.data).toBe('string');

    const body = res.data as string;

    // Тело — валидный JSON, а не текст ошибки провайдера/стектрейс.
    const parsed = JSON.parse(body);
    expect(parsed).toHaveProperty('ok');

    // Ключ OpenRouter: `sk-or-v1-…`. В ответе его нет ни в одном поле —
    // ни целиком, ни в тексте ошибки модели (см. `LEAK_PATTERNS`).
    //
    // Важно: проверяется ЗНАЧЕНИЕ ключа, а не имя env-переменной. Текст
    // `OPENROUTER_API_KEY не задан` (пустое окружение локального стенда) —
    // легальный ответ: имя переменной документировано в `docs/areas/env-vars.md`
    // и секретом не является. Поэтому запрещены только `sk-or-…`/`sk-…`
    // и пары «поле ключа + длинное значение», но не упоминание `api_key`
    // в человекочитаемой причине отказа.
    expectNoSecretLeak(body, 'тело health');
  });
});
