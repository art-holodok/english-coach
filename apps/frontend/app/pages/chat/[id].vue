<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { useChatStream } from '~/composables/useChatStream';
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

/** Ссылка на прокручиваемую ленту. */
const feed = ref<HTMLElement | null>(null);
/** Пользователь у нижнего края — новые сообщения можно догонять автопрокруткой. */
const pinned = ref(true);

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

  chatError.value = null;
  pendingUser.value = null;
  await send(sessionId, content, { retry: true });
}

function openSettings(): void {
  profileOpen.value = true;
}

/* `Esc` — сначала закрыть настройки, потом остановить стрим. Своими силами нужно
   потому, что в `layouts/app.vue` есть безусловный `escape`-шорткат: Nuxt UI на
   совпадении делает `preventDefault()`, и слой reka-ui сам не закроется.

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
  if (!profileOpen.value && !streaming.value) return shortcuts;

  shortcuts.escape = {
    usingInput: true,
    handler: () => {
      if (profileOpen.value) {
        profileOpen.value = false;
        return;
      }
      if (streaming.value) stop();
    },
  };

  return shortcuts;
});

defineShortcuts(pageShortcuts);

// Уход со страницы (навигация в приложении) отменяет запрос: сервер по `close`
// сохранит частичный ответ с пометкой. Закрытие вкладки браузер обрывает сам.
onUnmounted(() => stop());
</script>

<template>
  <div
    class="mx-auto flex h-[calc(100dvh-20rem)] w-full max-w-[72ch] flex-col gap-3 lg:h-[calc(100dvh-18rem)] xl:h-[calc(100dvh-6rem)]"
  >
    <!--
      Высота — остаток контентной области оболочки, а не всего вьюпорта: иначе
      документ получает второй вертикальный скролл (страница + лента).

      Бюджет (замер по факту, слагаемые снизу вверх): в мобильной полосе оболочки
      44px (`h-11`, шапки на `lg+` нет — задача `shell_rail_states`), отступы
      контентной области (`p-3.5`/`p-4`/`p-6` — 28/32/48px), на `<xl` под
      страницей стоит виджет «Активность за неделю» (182px + `gap-4`), на `xl` он
      уже рядом, поэтому из бюджета уходит. Тумблер режима («Разбор» /
      «Свободный разговор», D29) — ещё одна строка в шапке занятия (кнопка 36px
      + зазор), поэтому из бюджета дополнительно уходит 40px: 320px (база) /
      288px (`lg`) / 96px (`xl`). Значения берут запас в несколько пикселей —
      перелив (второй скролл) страшнее запаса, из-за которого композер стоит на
      пару пикселей выше.
    -->
    <!-- Шапка занятия: назад, заголовок, дата, настройки профиля -->
    <header class="shrink-0 space-y-1">
      <div class="flex items-start gap-2">
        <UButton
          to="/chat"
          color="neutral"
          variant="ghost"
          size="lg"
          icon="i-lucide-arrow-left"
          aria-label="К списку занятий"
        />

        <div class="min-w-0 flex-1">
          <h1 class="truncate text-lg font-semibold tracking-tight text-highlighted sm:text-xl">
            {{ sessionTitle }}
          </h1>
          <p class="text-xs text-muted">
            {{ sessionDate }} · {{ messagesCountLabel(messages.length) }}
          </p>
        </div>

        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-settings-2"
          aria-label="Настройки профиля"
          @click="openSettings"
        >
          <span class="sr-only sm:not-sr-only">Настройки профиля</span>
        </UButton>
      </div>

      <!-- Режим занятия (D29): «Разбор» с мягкой коррекцией или «Свободный разговор». -->
      <ChatCoachingToggle />
    </header>

    <!-- Лента сообщений -->
    <div
      ref="feed"
      class="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-default bg-default p-3 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none focus-visible:ring-inset sm:p-4"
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
        <p class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
          <UBadge color="neutral" variant="subtle" size="sm">{{ chatError.code }}</UBadge>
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
        @stop="stop"
      />
    </div>

    <ChatProfilePanel v-model:open="profileOpen" />
  </div>
</template>
