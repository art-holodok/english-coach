/**
 * Типы, пределы и подписи раздела «Сочинения» (этап 6: D21/D26/D29).
 *
 * Повторяют ответы бэкенда (`apps/backend/src/essays/essays.service.ts`), чтобы
 * клиент и сервер не расходились молча (как `utils/chat.ts`, `utils/progress.ts`).
 * Пределы (`8000` символов, `30` слов) продублированы из
 * `apps/backend/src/essays/essay.limits.ts`: экран считает счётчик и порог
 * **сам**, иначе кнопка «Отправить» либо врёт, либо ждёт ответа сервера на
 * каждую букву. Расхождение ловится ответом `400` — он всё равно показывается.
 *
 * Что здесь есть и почему:
 *  - **статус** — `draft` (правится) → `submitted` (разбор идёт) → `reviewed`
 *    (разбор готов) | `failed` (модель не ответила, текст цел). Статус на экране
 *    всегда с сервера: его вычисляет `GET /api/essays/:id` по задаче разбора, а
 *    колонка `essays.status` — кэш для списка;
 *  - **разбор** — ошибки журнала `error_events` с подписями тем (`topicLabelRu`),
 *    общий отзыв модели (`feedback`) и причина неудачи (`failure`) **готовым
 *    русским текстом**: коды провайдера («403», `llm_unavailable`) владельцу
 *    ничего не говорят (`DESIGN.md` §5);
 *  - **деградация без LLM** — тема вручную и разбор в `failed`; тексты ошибок
 *    темы/отправки живут здесь, чтобы экран и диалог не дублировали словарь.
 */

/* ───────────────────────── пределы ───────────────────────── */

/** Лимит текста сочинения (столько же уходит на разбор). */
export const ESSAY_TEXT_MAX = 8000;

/** Тема — заголовок сочинения в списке, а не абзац. */
export const ESSAY_TOPIC_MAX = 200;

/** Подсказка репетитора — одна-две фразы по-русски. */
export const ESSAY_HINT_MAX = 400;

/** Меньше 30 слов разбирать бессмысленно: ошибок не видно, статистику портит. */
export const ESSAY_MIN_WORDS = 30;

/** Пауза после последнего символа перед `PATCH` черновика. */
export const ESSAY_DRAFT_SAVE_DEBOUNCE_MS = 1500;

/** Период опроса статуса разбора (не чаще раза в 3–5 с). */
export const ESSAY_POLL_INTERVAL_MS = 4000;

/**
 * Сколько раз опрашиваем очередь, прежде чем перестать (30 × 4 с ≈ 2 минуты).
 *
 * «Вечного спиннера» быть не должно: разбор идёт фоном, а зависшая задача
 * (воркер упал, модель висит) — это повод показать «идёт дольше обычного» и
 * кнопку «Проверить», а не бесконечную загрузку.
 */
export const ESSAY_POLL_MAX_ATTEMPTS = 30;

/** Сколько сочинений просит список (`GET /api/essays`). */
export const ESSAY_LIST_LIMIT = 30;

/* ───────────────────────── типы ───────────────────────── */

/** Статус сочинения (см. `essays/entities/essay.entity.ts`). */
export type EssayStatus = 'draft' | 'submitted' | 'reviewed' | 'failed';

/** Откуда тема: придумал репетитор (модель) или вписал владелец сам. */
export type EssayTopicSource = 'llm' | 'manual';

/** Сочинение в списке (`GET /api/essays`) — без текста и разбора. */
export interface EssaySummary {
  id: number;
  topic: string;
  topicSource: EssayTopicSource;
  status: EssayStatus;
  /** Длина текста в словах (считает сервер). */
  wordCount: number;
  /** Сколько ошибок нашлось в журнале по этому сочинению. */
  errorCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Одна ошибка разбора: тема с подписью и «как было → как надо». */
export interface EssayErrorItem {
  id: number;
  /** Код темы (`articles`, `tense`…). */
  topic: string;
  /** Подпись темы по-русски («Артикли»). */
  topicLabelRu: string;
  /** Как было в сочинении. */
  excerpt: string;
  /** Как надо. */
  correction: string;
  confidence: number;
  createdAt: string;
}

/** Причина неудачного разбора: код для отладки и готовый русский текст. */
export interface EssayFailure {
  code: string;
  message: string;
}

/** Сочинение целиком и его разбор (`GET /api/essays/:id`). */
export interface EssayDetail extends EssaySummary {
  text: string;
  /** Подсказка репетитора к теме; `null` — тема была ручной. */
  hint: string | null;
  /** Сколько слов просил репетитор (80–150); `null` — тема была ручной. */
  targetWords: number | null;
  /** Общий отзыв модели, если она его дала. */
  feedback: string | null;
  errors: EssayErrorItem[];
  /** `null` — разбор не падал. */
  failure: EssayFailure | null;
  /** `true` — можно нажать «Попробовать снова» / «Разобрать снова». */
  canRetry: boolean;
}

/** Список сочинений с листанием (`GET /api/essays`). */
export interface EssayList {
  items: EssaySummary[];
  total: number;
  limit: number;
  offset: number;
}

/** Задание от репетитора (`POST /api/essays/topic`). */
export interface EssayTopicSuggestion {
  topic: string;
  hint: string;
  targetWords: number;
}

/* ───────────────────────── дефолты ───────────────────────── */

/** Пустой список — дефолт `useAsyncData`, пока ответ не пришёл. */
export function emptyEssayList(): EssayList {
  return { items: [], total: 0, limit: ESSAY_LIST_LIMIT, offset: 0 };
}

/**
 * Пустая деталь — дефолт `useAsyncData` на вложенном экране.
 *
 * Нужна, чтобы шаблон не проверял `data.value?.` в двадцати местах: до ответа
 * экран показывает скелетон, а не «сочинение без темы».
 */
export function emptyEssayDetail(id = 0): EssayDetail {
  return {
    id,
    topic: '',
    topicSource: 'manual',
    status: 'draft',
    wordCount: 0,
    errorCount: 0,
    createdAt: '',
    updatedAt: '',
    text: '',
    hint: null,
    targetWords: null,
    feedback: null,
    errors: [],
    failure: null,
    canRetry: false,
  };
}

/* ───────────────────────── подписи и счётчики ───────────────────────── */

/** Статус словами: владелец читает состояние, а не код. */
export const ESSAY_STATUS_LABELS: Record<EssayStatus, string> = {
  draft: 'Черновик',
  submitted: 'На разборе',
  reviewed: 'Разобрано',
  failed: 'Разбор не удался',
};

/**
 * Цвет бейджа статуса.
 *
 * `error` не берём даже для неудачи (D29: интерфейс не «кричит»): разбор можно
 * повторить, текст цел, поэтому это предупреждение, а не авария. Подробный
 * текст с причиной показывает `UAlert` в блоке разбора.
 */
export const ESSAY_STATUS_COLORS: Record<
  EssayStatus,
  'neutral' | 'info' | 'success' | 'warning'
> = {
  draft: 'neutral',
  submitted: 'info',
  reviewed: 'success',
  failed: 'warning',
};

/** Иконки статуса — те же смыслы, что в прогрессе: ожидание/готово/не вышло. */
export const ESSAY_STATUS_ICONS: Record<EssayStatus, string> = {
  draft: 'i-lucide-pencil-line',
  submitted: 'i-lucide-loader',
  reviewed: 'i-lucide-circle-check',
  failed: 'i-lucide-triangle-alert',
};

/**
 * Число слов — так же, как считает сервер (`countWords` в `distill.prompt.ts`):
 * по пробельным промежуткам. Расхождение хотя бы в слове сдвигало бы порог
 * «30 слов» и кнопка отправки спорила бы с ответом `400`.
 */
export function countEssayWords(text: string): number {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/** «120 слов» с согласованием — для счётчика и подсказок. */
export function essayWordsLabel(count: number): string {
  const value = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  const mod10 = value % 10;
  const mod100 = value % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? 'слово'
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? 'слова'
        : 'слов';
  return `${value} ${word}`;
}

/* ───────────────────────── ошибки ───────────────────────── */

/**
 * Коды шлюза темы → русский текст.
 *
 * `503` не ошибка экрана: сочинение пишется руками, поэтому в диалоге остаётся
 * поле темы, а сообщение объясняет, что делать дальше (`DESIGN.md` §5 — без
 * кодов и трассировок).
 */
export const ESSAY_TOPIC_ERROR_TEXTS: Record<string, string> = {
  llm_unavailable:
    'Репетитор сейчас не отвечает. Впишите тему сами — сочинение можно написать и без него.',
  llm_model_unavailable:
    'Выбранная модель недоступна. Повторите — сервер попробует другую, или впишите тему сами.',
  llm_budget_exceeded:
    'На сегодня лимит токенов исчерпан — тема от репетитора вернётся завтра. Пока впишите тему сами.',
  llm_invalid_json:
    'Модель ответила не по формату. Попробуйте ещё раз или впишите тему сами.',
  llm_paid_model_forbidden:
    'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера — тему впишите сами.',
};

/** Русский текст ошибки темы: по коду, иначе — то, что пришло с сервера. */
export function essayTopicErrorText(code?: string | null, fallback?: string | null): string {
  if (code && ESSAY_TOPIC_ERROR_TEXTS[code]) return ESSAY_TOPIC_ERROR_TEXTS[code];
  const message = String(fallback ?? '').trim();
  return message || 'Тема от репетитора сейчас не получилась. Впишите её сами.';
}

/**
 * Коды отправки на разбор → русский текст.
 *
 * `400` (`essay_too_short`, `essay_empty`) и `409` (`essay_already_reviewed`)
 * объясняют, что именно не так и что нажать: «добавьте ещё N слов», «нажмите
 * "Разобрать снова"». Текст сервера при этом не выбрасываем — он несёт цифры.
 */
export const ESSAY_SUBMIT_ERROR_TEXTS: Record<string, string> = {
  essay_too_short: `Разбор не запустится: нужно минимум ${ESSAY_MIN_WORDS} слов. Добавьте ещё несколько фраз и отправьте снова.`,
  essay_empty: 'Сочинение пустое — напишите текст и отправьте ещё раз.',
  essay_already_reviewed:
    'Это сочинение уже разобрано. Нажмите «Разобрать снова», чтобы получить новый разбор.',
  essay_not_draft: 'Сочинение уже отправлено — текст заморожен. Создайте новое сочинение.',
  essay_not_found: 'Сочинение не найдено — возможно, оно удалено.',
};

/** Русский текст ошибки отправки: предпочитаем сообщение сервера (в нём цифры). */
export function essaySubmitErrorText(code?: string | null, fallback?: string | null): string {
  const message = String(fallback ?? '').trim();
  if (message) return message;
  if (code && ESSAY_SUBMIT_ERROR_TEXTS[code]) return ESSAY_SUBMIT_ERROR_TEXTS[code];
  return 'Отправить не удалось. Проверьте соединение и попробуйте ещё раз.';
}
