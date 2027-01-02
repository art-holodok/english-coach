<script setup lang="ts">
import { useActivityTime } from '~/composables/useActivityTime';
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { useChatStream } from '~/composables/useChatStream';
import { TTS_SPEED_DEFAULT, normalizeTtsSpeed } from '~/utils/speech';
import {
  chatErrorTitle,
  emptySessionDetail,
  messagesCountLabel,
  type ChatErrorEvent,
  type ChatSessionDetail,
} from '~/utils/chat';
import { formatDateTime } from '~/utils/datetime';

/**
 * /chat/:id — занятие: лента реплик и поле ввода.
 *
 * Ответ приходит потоком (SSE через Nitro-прокси): текст дорастает по мере
 * генерации, «печатает» виден до первого токена, «Стоп» отменяет запрос — и
 * сервер сохраняет частичный ответ с пометкой «оборвался».
 *
 * Источник правды — сервер: пока идёт стрим, на экране живут только черновики
 * (`pendingUser`, `streamDraft`), а после завершения (успех, ошибка, отмена)
 * лента перечитывается `refresh()` — поэтому id сообщений, заголовок занятия и
 * пометка обрыва всегда совпадают с тем, что лежит в истории. «Повторить»
 * отправляет ту же реплику с `retry`: сервер переиспользует уже сохранённый
 * вопрос и убирает прерванный ответ, история не раздваивается.
 *
 * Автоскролл не выдёргивает: если пользователь прокрутил вверх, новые порции
 * текста не тянут ленту вниз, пока он не вернётся к низу.
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Бренд для заголовка вкладки — из `useBranding()` (не хардкодим: в проде он
 * настраивается `BRAND_TITLE`). Вызов — до первых `await`: композабл внутри
 * работает с `useAsyncData`.
 */
const { title: brandTitle } = useBranding();

const route = useRoute();
const api = useApi();
const toast = useToast();

// Активное время на экране — для «Плана» (этап 8.1). Вызов до первых `await`:
// композабл вешает `onMounted`/`onBeforeUnmount`.
useActivityTime('chat');

/**
 * Озвучка ответов (задача 12.2, D24): один плеер на страницу — одновременно
 * звучит не больше одной озвучки. Ошибки синтеза — тихий русский тост, реплика
 * остаётся на экране. Вызов до первых `await`: композабл вешает `onMounted`
 * (чтение переключателя из localStorage) и `onBeforeUnmount` (стоп).
 */
const speechOutput = useSpeechOutput({
  onError: (message) => {
    toast.add({
      title: message,
      icon: 'i-lucide-volume-x',
      color: 'neutral',
    });
  },
});
const {
  enabled: speechEnabled,
  toggleEnabled: toggleSpeechEnabled,
  toggle: toggleMessageSpeech,
  speak: speakText,
  stop: stopSpeech,
  phaseFor: speechPhaseFor,
  dispose: disposeSpeech,
} = speechOutput;

const sessionId = Number(route.params.id);
if (!Number.isInteger(sessionId) || sessionId <= 0) {
  throw createError({ statusCode: 404, statusMessage: 'Занятие не найдено' });
}

const { data, status, refresh, error: fetchError } = await useAsyncData<ChatSessionDetail>(
  `chat-session:${sessionId}`,
  () => api.request<ChatSessionDetail>(`/sessions/${sessionId}`),
  { default: () => emptySessionDetail(sessionId) },
);

const messages = computed(() => data.value?.messages ?? []);

/** Скорость озвучки из общих настроек (`settings.speech.ttsSpeed`, дефолт 1.0). */
const { data: voiceSettings } = await useAsyncData<{ speech?: { ttsSpeed?: number } }>(
  'chat-speech-settings',
  () => api.request<{ speech?: { ttsSpeed?: number } }>('/settings'),
  { default: () => ({}) },
);
const ttsSpeed = computed(() =>
  normalizeTtsSpeed(voiceSettings.value?.speech?.ttsSpeed, TTS_SPEED_DEFAULT),
);
/** Заголовок из события `start` — чтобы шапка обновилась, не дожидаясь перезагрузки. */
const startedTitle = ref('');
const sessionTitle = computed(() => startedTitle.value || data.value?.title || 'Занятие');
const sessionDate = computed(() => formatDateTime(data.value?.occurredAt));

/**
 * Заголовок вкладки — по содержимому (название занятия).
 */
useHead({ title: computed(() => `${sessionTitle.value} · ${brandTitle.value}`) });

/* ───────────────────────── состояние ленты ───────────────────────── */

/** Что набрано в поле ввода. */
const draft = ref('');
/** Реплика ученика, которой ещё нет в данных с сервера. */
const pendingUser = ref<string | null>(null);
/** Накопленный ответ репетитора во время стрима. */
const streamDraft = ref('');
/** Ошибка стрима: показываем строку с кодом и «Повторить». */
const chatError = ref<ChatErrorEvent | null>(null);
/** Последняя отправленная реплика — её повторяем после ошибки. */
const lastSent = ref<string | null>(null);
/** Панель настроек профиля. */
const profileOpen = ref(false);
/** Диалог «Лексика из занятия»: предпросмотр слов и чанков из диалога. */
const extractionOpen = ref(false);

/** Ссылка на прокручиваемую ленту. */
const feed = ref<HTMLElement | null>(null);
/** Пользователь у нижнего края — новые сообщения можно догонять автопрокруткой. */
const pinned = ref(true);
/** Последний озвученный/увиденный ответ репетитора — чтобы не читать старый. */
let lastAssistantId: number | null =
  [...messages.value].reverse().find((item) => item.role === 'assistant')?.id ?? null;
/** Ждём окончания SSE, чтобы озвучить новый ответ (только после отправки реплики). */
let autoSpeakPending = false;
/** Генерацию остановил пользователь («Стоп»/Esc) — автоозвучка не нужна. */
let streamStoppedByUser = false;

const { streaming, send, stop } = useChatStream({
  onStart: (event) => {
    if (event.title) startedTitle.value = event.title;
  },
  onDelta: (text) => {
    streamDraft.value += text;
  },
  onError: (event) => {
    chatError.value = event;
  },
  // Поток закончился любым способом: сервер уже сохранил, что смог, — перечитываем.
  onClose: async () => {
    try {
      await refresh();
    } finally {
      pendingUser.value = null;
      streamDraft.value = '';
    }

    // Автоозвучка нового ответа (задача 12.2): только успешный ответ, не «Стоп»
    // и не ошибка; одновременно звучит максимум одна озвучка (композабл сам
    // останавливает прежнюю). Оборванный/пустой ответ не читаем.
    const shouldSpeak =
      autoSpeakPending && speechEnabled.value && !streamStoppedByUser && !chatError.value;
    autoSpeakPending = false;
    streamStoppedByUser = false;

    const lastAssistant = [...messages.value].reverse().find((item) => item.role === 'assistant');
    if (
      shouldSpeak &&
      lastAssistant &&
      lastAssistant.id !== lastAssistantId &&
      !lastAssistant.interrupted &&
      lastAssistant.content.trim()
    ) {
      void speakText(lastAssistant.id, lastAssistant.content, ttsSpeed.value);
    }
    if (lastAssistant) lastAssistantId = lastAssistant.id;
  },
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить занятие';
});

/* ───────────────────────── автоскролл ───────────────────────── */

function onScroll(): void {
  const element = feed.value;
  if (!element) return;
  // «У низа» — запас 80 px: палец не должен попадать точно в пиксель.
  pinned.value = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
}

function scrollToBottom(force = false): void {
  const element = feed.value;
  if (!element) return;
  if (!force && !pinned.value) return;
  element.scrollTop = element.scrollHeight;
}

watch(
  [() => messages.value.length, streamDraft, pendingUser, chatError, streaming],
  async () => {
    await nextTick();
    scrollToBottom();
  },
);

onMounted(() => {
  // Открыли занятие — показываем последние реплики, а не первую.
  scrollToBottom(true);
});

/* ───────────────────────── действия ───────────────────────── */

/** Отправить набранное. */
async function submit(): Promise<void> {
  const content = draft.value.trim();
  if (!content || streaming.value) return;

  stopSpeech();
  autoSpeakPending = true;
  streamStoppedByUser = false;
  chatError.value = null;
  lastSent.value = content;
  pendingUser.value = content;
  draft.value = '';
  pinned.value = true;
  await nextTick();
  scrollToBottom(true);

  await send(sessionId, content);
}

/**
 * «Повторить» после ошибки: тот же текст, но `retry: true`.
 *
 * Реплика ученика уже в истории — новую не показываем и не создаём.
 */
async function retry(): Promise<void> {
  const content = lastSent.value;
  if (!content || streaming.value) return;

  stopSpeech();
  autoSpeakPending = true;
  streamStoppedByUser = false;
  chatError.value = null;
  pendingUser.value = null;
  await send(sessionId, content, { retry: true });
}

/** «Стоп» генерации: останавливает и ответ, и его озвучку. */
function stopGeneration(): void {
  stopSpeech();
  streamStoppedByUser = true;
  stop();
}

/** Клик по кнопке «Озвучить» у сообщения: играет/грузится — стоп, иначе синтез. */
function speakMessage(message: { id: number; content: string }): void {
  void toggleMessageSpeech(message.id, message.content, ttsSpeed.value);
}

function openSettings(): void {
  profileOpen.value = true;
}

/**
 * «Лексика из занятия»: слова и чанки, которые стоит выучить.
 *
 * Кнопка неактивна, пока в занятии нет реплик: извлекать нечего, а запрос к
 * модели тратит дневной лимит токенов. Диалог сам зовёт сервер и сохраняет
 * выбранное — странице не нужно ничего перечитывать (словарь живёт на `/dictionary`).
 */
function openExtraction(): void {
  if (messages.value.length === 0) return;
  extractionOpen.value = true;
}

/* `Esc` — сначала закрыть настройки, потом остановить стрим. Своими силами нужно
   потому, что Nuxt UI на совпадении шортката делает `preventDefault()`, и слой
   reka-ui сам не закроется.

   `usingInput: true` — без него Nuxt UI глушит шорткат, пока фокус в поле ввода,
   то есть самый частый случай (ученик печатает и хочет отменить ответ) не работал.
   Шорткат объявлен только когда есть что закрывать/останавливать: без этого
   `Esc` перехватывался бы на странице зря. `Enter`/`Shift+Enter` не задеты —
   это отдельные обработчики композера, а не шорткаты страницы. */
type PageShortcuts = Record<
  string,
  { usingInput?: boolean | string; handler: () => void }
>;

const pageShortcuts = computed<PageShortcuts>(() => {
  const shortcuts: PageShortcuts = {};
  // Диалог лексики закрывает `Esc` сам (reka-ui): страница в это время молчит,
  // иначе первый `Esc` остановил бы ответ репетитора под открытым диалогом.
  if (extractionOpen.value) return shortcuts;
  if (!profileOpen.value && !streaming.value) return shortcuts;

  shortcuts.escape = {
    usingInput: true,
    handler: () => {
      if (profileOpen.value) {
        profileOpen.value = false;
        return;
      }
      if (streaming.value) stopGeneration();
    },
  };

  return shortcuts;
});

defineShortcuts(pageShortcuts);

// Уход со страницы (навигация в приложении) отменяет запрос и глушит озвучку:
// сервер по `close` сохранит частичный ответ с пометкой. Закрытие вкладки
// браузер обрывает сам.
onUnmounted(() => {
  stop();
  disposeSpeech();
});

// Переход на другое занятие по тому же маршруту (`/chat/:id`) Nuxt делает без
// размонтирования — глушим озвучку и здесь, иначе прошлый ответ дочитывался бы
// на чужой странице.
onBeforeRouteUpdate((to, from) => {
  if (to.params.id !== from.params.id) {
    stop();
    disposeSpeech();
  }
});
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col gap-3">
    <!--
      Высота — контентная область оболочки, а не весь вьюпорт: иначе документ
      получает второй вертикальный скролл (страница + лента). `h-full` берёт
      высоту у `<main>` оболочки (задача `mockup_shell_layout`: прокручивается
      только он), поэтому арифметики «вьюпорт минус шапка и отступы» здесь
      больше нет — при смене отступов оболочки ломаться нечему.
    -->
    <!-- Шапка занятия: та же шапка вложенного экрана, что у сочинений и упражнений -->
    <SubpageHeader
      class="shrink-0"
      to="/chat"
      back-label="К списку занятий"
      :title="sessionTitle"
      truncate
    >
      <template #meta>
        <span>{{ sessionDate }} · {{ messagesCountLabel(messages.length) }}</span>
      </template>

      <template #actions>
        <!-- Голосовой режим (12.3): полноэкранный hands-free диалог по тому же занятию -->
        <UButton
          :to="`/voice/${sessionId}`"
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-audio-lines"
          aria-label="Голосовой режим"
        >
          <span class="hidden sm:inline">Голосовой режим</span>
        </UButton>

        <!-- Озвучка (12.2): автопроигрывание новых ответов, localStorage устройства -->
        <ChatSpeechToggle :enabled="speechEnabled" @toggle="toggleSpeechEnabled" />

        <!-- Лексика из занятия: предпросмотр слов и чанков из диалога -->
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-book-plus"
          aria-label="Лексика из занятия"
          :disabled="messages.length === 0"
          @click="openExtraction"
        >
          <span class="hidden sm:inline">Лексика из занятия</span>
        </UButton>

        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-settings-2"
          aria-label="Настройки профиля"
          @click="openSettings"
        >
          <!-- На мобильном кнопка иконочная (имя задаёт `aria-label`), с sm — с подписью.
               Поэтому `hidden sm:inline`, а не визуально-скрытый бокс 1×1: тот абсолютно
               позиционирован без позиционированного предка, уходит в начальный содержащий блок и
               раздувает scrollHeight за пределы `overflow-y-auto` у `<main>`. -->
          <span class="hidden sm:inline">Настройки профиля</span>
        </UButton>
      </template>

      <!-- Режим занятия (D29): «Разбор» с мягкой коррекцией или «Свободный разговор». -->
      <ChatCoachingToggle />
    </SubpageHeader>

    <!-- Лента сообщений -->
    <div
      ref="feed"
      class="surface-fill min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-default p-3 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none focus-visible:ring-inset sm:p-4"
      role="log"
      tabindex="0"
      aria-label="Переписка с репетитором"
      aria-live="polite"
      @scroll.passive="onScroll"
    >
      <!-- Загрузка: скелетоны той же формы, что и реплики -->
      <div v-if="status === 'pending' && messages.length === 0" class="space-y-4">
        <USkeleton class="h-16 w-2/3 rounded-xl" />
        <USkeleton class="ml-auto h-16 w-1/2 rounded-xl" />
        <USkeleton class="h-24 w-3/4 rounded-xl" />
      </div>

      <UAlert
        v-else-if="loadError"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        title="Занятие не открылось"
        :description="loadError"
        role="alert"
        :actions="[
          { label: 'К занятиям', color: 'neutral', variant: 'outline', size: 'lg', to: '/chat' },
        ]"
      />

      <!-- Пустое занятие: приглашение, а не пустой экран -->
      <div
        v-else-if="messages.length === 0 && !pendingUser && !streamDraft"
        class="flex h-full flex-col items-center justify-center gap-2 px-4 text-center"
      >
        <UIcon name="i-lucide-message-circle" class="size-8 text-muted" />
        <p class="text-sm font-medium text-highlighted">Начнём</p>
        <p class="max-w-sm text-sm text-muted">
          Напишите по-английски: что хотите отработать, о чём поговорить или что
          разобрать из последнего чтения.
        </p>
      </div>

      <div v-else class="space-y-4">
        <ChatMessage
          v-for="message in messages"
          :key="message.id"
          :role="message.role"
          :content="message.content"
          :interrupted="message.interrupted"
          :speakable="message.role === 'assistant'"
          :speech-state="message.role === 'assistant' ? speechPhaseFor(message.id) : 'idle'"
          @speak="speakMessage(message)"
        />

        <ChatMessage v-if="pendingUser" role="user" :content="pendingUser" />

        <ChatMessage v-if="streamDraft" role="assistant" :content="streamDraft" streaming />
        <ChatTypingIndicator v-else-if="streaming" />
      </div>
    </div>

    <!--
      Ошибка стрима: человеческий текст + код шлюза + «Повторить» без дублирования
      истории. Техническая причина (`details` — ответ провайдера, DNS и т.п.) на экран
      не выводится: DESIGN.md §5 — текст для человека, без кодов и трассировок.
    -->
    <UAlert
      v-if="chatError"
      class="shrink-0"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      :title="chatErrorTitle(chatError.code)"
      role="alert"
    >
      <template #description>
        <p>{{ chatError.message }}</p>
        <p class="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <UBadge color="neutral" variant="subtle">{{ chatError.code }}</UBadge>
        </p>
      </template>

      <template #actions>
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-rotate-ccw"
          :disabled="streaming || !lastSent"
          @click="retry"
        >
          Повторить
        </UButton>
      </template>
    </UAlert>

    <!-- Композер: Enter — отправить, Shift+Enter — новая строка, «Стоп» во время стрима -->
    <div class="shrink-0" :style="{ paddingBottom: 'env(safe-area-inset-bottom)' }">
      <ChatComposer
        v-model="draft"
        :streaming="streaming"
        @submit="submit"
        @stop="stopGeneration"
      />
    </div>

    <ChatProfilePanel v-model:open="profileOpen" />
    <ChatLexemeExtractionDialog v-model:open="extractionOpen" :session-id="sessionId" />
  </div>
</template>
