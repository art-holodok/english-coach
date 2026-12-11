/**
 * Зашитый каталог бесплатных моделей OpenRouter — то, из чего владелец выбирает
 * «мозг программы» и модель для общения (задача `settings_page_llm_model`).
 *
 * Зачем каталог в коде, а не в env: `LLM_MODELS` — техническая настройка стенда,
 * её правит тот, у кого есть доступ к серверу. Модель, на которой работает
 * разбор ошибок и занятия, — продуктовый выбор владельца, поэтому список
 * вариантов живёт рядом с кодом (обновляется вместе с ним), а выбранное
 * значение — в `settings.llm`.
 *
 * Правила каталога:
 *   - только `:free`-модели (D27/`llm_gateway`: платные запрещены, шлюз всё равно
 *     откажет кодом `llm_paid_model_forbidden` — это второй рубеж);
 *   - `supportsJson` — модель умеет `response_format: { type: 'json_object' }`.
 *     Дистилляция ошибок просит именно его, поэтому модель без JSON нельзя
 *     поставить «мозгом» (проверяет `SettingsService`);
 *   - `label`/`note` — то, что видит владелец в селекторе: подпись и одна фраза
 *     «зачем эту модель брать». Захардкоженных копий каталога на фронтенде нет:
 *     `GET /api/settings` отдаёт его полем `llm.catalog`.
 *
 * Список снят с живого `GET /api/v1/models` (через прокси D27). Модели у
 * провайдера снимают с продакшена — тогда вызов получает 404
 * (`llm_model_unavailable`), и вызывающий код повторяет запрос на дефолтной
 * модели каталога (`ChatService`/`DistillService`), а каталог правится здесь.
 */

/** Одна модель каталога — ровно то, что видно в селекторе и нужно серверу. */
export interface LlmCatalogModel {
  /** id модели у провайдера — то, что уходит в `model` запроса. */
  id: string;
  /** Подпись в селекторе: имя, размер и особенность модели. */
  label: string;
  /** Одна фраза «для чего она» — чтобы выбор не был гаданием. */
  note: string;
  /** Умеет строгий JSON (`response_format`) — обязательное условие для «мозга». */
  supportsJson: boolean;
}

/**
 * «Мозг программы» по умолчанию: разбор ошибок, извлечение лексики и будущие
 * разборы. Умеет `response_format`, поэтому дистилляция работает без сюрпризов.
 */
export const DEFAULT_BRAIN_MODEL = 'nvidia/nemotron-3.5-super-vl:free';

/** Модель для общения и заданий по умолчанию (занятия с репетитором). */
export const DEFAULT_CHAT_MODEL = 'google/gemma-4-31b-it:free';

/** Каталог: пять самых сильных бесплатных моделей провайдера. */
export const LLM_CATALOG: LlmCatalogModel[] = [
  {
    id: DEFAULT_BRAIN_MODEL,
    label: 'Nemotron 3.5 Super — 120B MoE / 12B active, 1M',
    note: 'Основная модель: разбор ошибок и извлечение лексики. Умеет строгий JSON.',
    supportsJson: true,
  },
  {
    id: DEFAULT_CHAT_MODEL,
    label: 'Gemma 4 31B — dense 30.7B, thinking',
    note: 'Для общения и заданий: ровный разговорный английский. Умеет строгий JSON.',
    supportsJson: true,
  },
  {
    id: 'meta/muse-ember-1.1:free',
    label: 'Muse Ember 1.1 — 1M контекст, агентика',
    note: 'Альтернатива для обеих ролей: длинный контекст, уверенно держит инструкции.',
    supportsJson: true,
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    label: 'Nemotron 3 Ultra — 550B MoE / 55B active',
    note: 'Только для общения: не умеет строгий JSON, поэтому «мозгом» быть не может.',
    supportsJson: false,
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    label: 'Gemma 4 26B A4B — быстрый MoE',
    note: 'Альтернатива для обеих ролей: отвечает заметно быстрее крупных моделей.',
    supportsJson: true,
  },
];

/** id каталога — для проверок «модель из каталога?» без обхода массива. */
export const LLM_CATALOG_IDS: readonly string[] = LLM_CATALOG.map((model) => model.id);

/** Модель каталога по id (`undefined` — такого id в каталоге нет). */
export function catalogModel(id: unknown): LlmCatalogModel | undefined {
  const key = typeof id === 'string' ? id.trim() : '';
  if (!key) return undefined;
  return LLM_CATALOG.find((model) => model.id === key);
}

/** Есть ли модель в каталоге (чужой id в БД читается как дефолт). */
export function isCatalogModel(id: unknown): boolean {
  return catalogModel(id) !== undefined;
}

/**
 * Модель каталога, на которую повторяем вызов, если выбранная снята с
 * производства (404). Берём дефолтную для роли; если сломалась именно она —
 * первую подходящую другую (для «мозга» — обязательно с JSON).
 */
export function fallbackModel(role: 'brain' | 'chat', failed?: string): string {
  const preferred = role === 'brain' ? DEFAULT_BRAIN_MODEL : DEFAULT_CHAT_MODEL;
  const usable = (model: LlmCatalogModel) => role === 'chat' || model.supportsJson;

  if (preferred !== failed) return preferred;
  const other = LLM_CATALOG.find((model) => model.id !== failed && usable(model));
  return other?.id ?? preferred;
}
