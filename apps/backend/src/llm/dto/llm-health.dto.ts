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

/** Тело ответа `GET /api/llm/health`. */
export interface LlmHealthResponse {
  /** Хотя бы одна модель ответила. */
  ok: boolean;
  /** Задан ли `LLM_PROXY_URL` (D27: без прокси провайдер отвечает 403). */
  proxyConfigured: boolean;
  /** Результат по моделям: перебираем `LLM_MODELS` до первого успеха. */
  models: LlmHealthModel[];
  budget: LlmHealthBudget;
  /** Человеческая причина `ok: false`, если вызов вообще не состоялся (ключ, лимит). */
  error?: string;
}
