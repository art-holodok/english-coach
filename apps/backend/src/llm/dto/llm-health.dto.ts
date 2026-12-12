/**
 * Ответы `GET /api/llm/health` — проверка связи с провайдером.
 *
 * Эндпоинт под JWT: он тратит квоту и раскрывает, какие модели настроены,
 * поэтому анонимно недоступен. Ответ кэшируется в сервисе на 60 с, чтобы
 * частый healthcheck не жёг дневной лимит.
 */
export interface LlmHealthModel {
  /** id модели из `LLM_MODELS`. */
  id: string;
  /** Ответила ли модель на короткий «ping» (1 токен). */
  ok: boolean;
  /** Сколько шёл запрос к этой модели, мс. */
  ms: number;
  /** Понятная причина отказа (код/статус провайдера), без ключа. */
  error?: string;
}

/** Расход токенов за календарный день сервера. */
export interface LlmHealthBudget {
  used: number;
  limit: number;
}

/**
 * Модель каталога (`LLM_CATALOG`) в ответе health.
 *
 * Зачем: `models` проверяет только `LLM_MODELS` — технический список стенда.
 * Модель, которую владелец выбирает на `/settings`, может быть «мёртвой» (429
 * у провайдера, снята с производства), и без этой секции это видно только по
 * жалобе «репетитор молчит».
 */
export interface LlmHealthCatalogModel extends LlmHealthModel {
  /** Есть ли модель в `LLM_MODELS` (тогда её результат уже в `models`). */
  inModels: boolean;
  /** Шлюз недавно получил от неё 429 и пропускает ее около минуты. */
  cooling: boolean;
}

/** Тело ответа `GET /api/llm/health`. */
export interface LlmHealthResponse {
  /** Хотя бы одна модель из `LLM_MODELS` ответила. */
  ok: boolean;
  /** Задан ли `LLM_PROXY_URL` (D27: без прокси провайдер отвечает 403). */
  proxyConfigured: boolean;
  /** Результат по моделям: перебираем `LLM_MODELS` до первого успеха. */
  models: LlmHealthModel[];
  /**
   * Модели каталога `settings` с их статусом (каждая проверяется коротким пингом,
   * 3 с на модель). Не приходит, если вызов вообще не состоялся (нет ключа,
   * пуст `LLM_MODELS`, исчерпан лимит).
   */
  catalog?: LlmHealthCatalogModel[];
  budget: LlmHealthBudget;
  /** Человеческая причина `ok: false`, если вызов вообще не состоялся (ключ, лимит). */
  error?: string;
}
