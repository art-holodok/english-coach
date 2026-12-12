/**
 * Типы и мелкие помощники раздела «Занятия» (чат с репетитором).
 *
 * Один источник форм ответов `/api/sessions*` и `/api/profile`: экраны
 * `/chat`, `/chat/:id` и панель профиля берут типы отсюда, а не описывают
 * свои (иначе клиент и сервер расходятся молча).
 */

import type { ProgressOverview, ProgressTopic } from '~/utils/progress';

/* ───────────────────────── профиль ученика ───────────────────────── */

/** Уровни CEFR — та же лестница, что на сервере (`CEFR_LADDER` в `errors/level.service.ts`). */
export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B1+', 'B2', 'C1', 'C2'] as const;

/**
 * Пункты селекта уровня.
 *
 * Пункта «не задан» с пустым `value` здесь быть не может: `USelect` (reka-ui
 * `SelectItem`) запрещает пустую строку как значение — пустая строка занята
 * сбросом выбора, поэтому на таком пункте падал рендер. «Уровень не выбран» —
 * это `undefined` модели, селект показывает `LEVEL_PLACEHOLDER`.
 *
 * Сам селект в форме профиля **только для чтения** (D29): уровень вычисляет
 * сервер, владелец его не выбирает и не подтверждает.
 */
export const LEVEL_ITEMS: { label: string; value: string }[] = CEFR_LEVELS.map(
  (level) => ({ label: level, value: level }),
);

/** Подпись пустого уровня — `placeholder` селекта, а не пункт списка. */
export const LEVEL_PLACEHOLDER = 'Не задан';

/** Пределы профиля — зеркало DTO: форма не даёт отправить заведомо неверное. */
export const PROFILE_LIMITS = {
  errors: 50,
  kind: 40,
  example: 200,
  goals: 20,
  goal: 200,
  method: 2000,
} as const;

/** Запись истории уровней. */
export interface LevelHistoryEntry {
  level: string;
  confirmedAt: string;
  note?: string;
}

/** Частая ошибка ученика. */
export interface ProfileError {
  kind: string;
  /**
   * Пример фразы; пустая строка — «фразу не вспомнил».
   *
   * Пример **необязателен** (и в форме, и в DTO): строка ошибки хранится,
   * если заполнена тема `kind`.
   */
  example: string;
  lastSeen: string;
}

/** Ответ `GET/PATCH /api/profile`. */
export interface LearnerProfile {
  id: number;
  level: string | null;
  levelHistory: LevelHistoryEntry[];
  goals: string[];
  errors: ProfileError[];
  method: { notes?: string };
  updatedAt: string;
}

/** Тело `PATCH /api/profile` — перечисленные поля и есть правка. */
export interface ProfilePatch {
  /**
   * Уровня здесь нет: он только для чтения (D29), его считает сервер по
   * свидетельствам. Сервер поле игнорирует, поэтому и отправлять его не нужно.
   */
  goals?: string[];
  errors?: ProfileError[];
  method?: { notes?: string };
}

/**
 * Сколько тем предлагать в поле «Тема».
 *
 * Панель профиля на телефоне — узкая колонка: 12 пунктов ещё читаются списком
 * (около двух экранов меню), больше — превращается в справочник.
 */
export const PROFILE_TOPIC_SUGGESTIONS_MAX = 12;

/** Ключ сравнения тем: подписи сравниваем без регистра и пробелов по краям. */
export function profileTopicKey(label: string): string {
  return label.trim().toLowerCase();
}

/**
 * Подсказки для поля «Тема» в форме профиля: темы, которые репетитор уже
 * зафиксировал в журнале (`GET /api/progress`).
 *
 * Порядок — по полезности владельцу: сначала темы в фокусе (в том же порядке,
 * что `progress.focus`), затем проблемные, затем «улучшается». Закрытые и ни
 * разу не встречавшиеся темы не предлагаем: подсказка должна опираться на факт
 * «это уже было в занятиях». В список идут **русские подписи** `labelRu`: тему
 * владелец пишет по-русски, код (`articles`) ему ничего не говорит.
 *
 * Функция терпит пустой/битый ответ (`null`) — это просто пустой список, форма
 * продолжает работать как ручной ввод.
 */
export function profileTopicSuggestions(
  overview: Pick<ProgressOverview, 'topics' | 'focus'> | null | undefined,
): string[] {
  const focusOrder = new Map(
    (overview?.focus ?? []).map((topic, index) => [topic.code, index] as const),
  );

  // Меньше — выше: темы в фокусе идут в своём порядке (0, 1), дальше проблемные
  // (100), затем «улучшается» (101). Внутри группы порядок оставляем серверный:
  // он уже отсортирован по частоте ошибок.
  const rank = (topic: ProgressTopic): number => {
    const focused = focusOrder.get(topic.code);
    if (focused !== undefined) return focused;
    return topic.status === 'problem' ? 100 : 101;
  };

  const labels: string[] = [];
  const seen = new Set<string>();

  for (const topic of [...(overview?.topics ?? [])].sort((a, b) => rank(a) - rank(b))) {
    if (!(topic.events > 0) || topic.status === 'closed') continue;
    const label = String(topic.labelRu ?? '').trim();
    if (!label) continue;
    const key = profileTopicKey(label);
    if (seen.has(key)) continue;
    seen.add(key);
    labels.push(label);
    if (labels.length >= PROFILE_TOPIC_SUGGESTIONS_MAX) break;
  }

  return labels;
}

/* ───────────────────────── занятия и сообщения ───────────────────────── */

/** Роль реплики. */
export type ChatRole = 'user' | 'assistant' | 'system';

/** Сообщение занятия в ответах API. */
export interface ChatMessage {
  id: number;
  role: ChatRole;
  content: string;
  /** `true` — ответ оборвался, текст неполный. */
  interrupted: boolean;
  tokensIn: number | null;
  tokensOut: number | null;
  createdAt: string;
}

/** Занятие в списке. */
export interface ChatSessionSummary {
  id: number;
  kind: string;
  title: string;
  occurredAt: string;
  createdAt: string;
  messageCount: number;
  lastMessageAt: string | null;
}

/** Ответ `GET /api/sessions`. */
export interface ChatSessionList {
  items: ChatSessionSummary[];
  total: number;
  /** Сколько занятий было за последние 7 календарных дней (включая сегодня). */
  weekCount: number;
}

/** Ответ `GET /api/sessions/:id`. */
export interface ChatSessionDetail {
  id: number;
  kind: string;
  title: string;
  occurredAt: string;
  createdAt: string;
  summary: string | null;
  messages: ChatMessage[];
}

/** Максимальная длина реплики — как в DTO на сервере. */
export const MESSAGE_MAX = 8000;

/** Пустое занятие — значение по умолчанию для `useAsyncData`. */
export function emptySessionDetail(id = 0): ChatSessionDetail {
  return {
    id,
    kind: 'chat',
    title: '',
    occurredAt: new Date(0).toISOString(),
    createdAt: new Date(0).toISOString(),
    summary: null,
    messages: [],
  };
}

/** «3 сообщения» / «1 сообщение» / «5 сообщений» — подпись в списке занятий. */
export function messagesCountLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} сообщение`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} сообщения`;
  return `${count} сообщений`;
}

/** Пустой список занятий. */
export function emptySessionList(): ChatSessionList {
  return { items: [], total: 0, weekCount: 0 };
}

/* ───────────────────────── стриминг (SSE) ───────────────────────── */

/** Событие `start`: что уже сохранено на сервере и как теперь зовётся занятие. */
export interface ChatStartEvent {
  sessionId: number;
  userMessageId: number;
  title: string;
  retry: boolean;
}

/** Событие `done`: ответ сохранён. */
export interface ChatDoneEvent {
  messageId: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  interrupted: boolean;
}

/** Событие `error`: понятный текст, код шлюза и техническая причина. */
export interface ChatErrorEvent {
  code: string;
  message: string;
  details?: string;
  partial?: boolean;
  messageId?: number | null;
}

/** Разобранный кадр SSE. */
export interface ChatSseFrame {
  event: string;
  data: Record<string, unknown>;
}

/**
 * Накопитель SSE: чанки приходят произвольными кусками, кадр заканчивается
 * пустой строкой. `flush()` отдаёт хвост — на случай обрыва без перевода строки.
 */
export function createSseBuffer() {
  let buffer = '';

  const drain = (): ChatSseFrame[] => {
    const frames: ChatSseFrame[] = [];
    let separator = buffer.indexOf('\n\n');
    while (separator >= 0) {
      const raw = buffer.slice(0, separator);
      buffer = buffer.slice(separator + 2);
      const frame = parseFrame(raw);
      if (frame) frames.push(frame);
      separator = buffer.indexOf('\n\n');
    }
    return frames;
  };

  return {
    push(chunk: string): ChatSseFrame[] {
      buffer += chunk;
      return drain();
    },
    flush(): ChatSseFrame[] {
      const raw = buffer;
      buffer = '';
      const frame = parseFrame(raw);
      return frame ? [frame] : [];
    },
  };
}

/** Один кадр SSE → событие. Комментарии (`: ping`) и мусор пропускаются. */
function parseFrame(raw: string): ChatSseFrame | null {
  const text = raw.replace(/\r/g, '').trim();
  if (!text || text.startsWith(':')) return null;

  let event = 'message';
  const dataLines: string[] = [];

  for (const line of text.split('\n')) {
    if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice('data:'.length).trim());
  }

  if (dataLines.length === 0) return null;

  try {
    const parsed = JSON.parse(dataLines.join('\n'));
    return { event, data: parsed && typeof parsed === 'object' ? parsed : { value: parsed } };
  } catch {
    return null;
  }
}

/** Заголовок ошибки для алерта по коду шлюза. */
export const CHAT_ERROR_TITLES: Record<string, string> = {
  llm_budget_exceeded: 'Дневной лимит токенов исчерпан',
  llm_unavailable: 'Репетитор не ответил',
  // Модель из настроек сняли с производства (404): сервер уже пробует
  // дефолтную из каталога, но и её ответ не пришёл.
  llm_model_unavailable: 'Выбранная модель недоступна',
  llm_paid_model_forbidden: 'Платная модель отключена',
  llm_invalid_json: 'Не удалось разобрать ответ',
  llm_aborted: 'Ответ отменён',
};

/** Заголовок алерта: по коду, иначе общий. */
export function chatErrorTitle(code: string | undefined): string {
  return (code && CHAT_ERROR_TITLES[code]) || 'Репетитор не ответил';
}
