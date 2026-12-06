<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import {
  emptySessionList,
  messagesCountLabel,
  type ChatSessionList,
  type ChatSessionSummary,
} from '~/utils/chat';
import { formatDateTime } from '~/utils/datetime';

/**
 * /chat — занятия с репетитором: список и вход в новый разговор.
 *
 * Что даёт: видно, о чём говорили и когда, можно продолжить с любого устройства —
 * история живёт на сервере. Начинать каждый раз с нуля не нужно: профиль
 * (уровень, цели, частые ошибки) репетитор получает сам, цели и методика
 * правятся кнопкой «Настройки профиля» (уровень считает сервер, D29).
 *
 * Данные — один `useAsyncData` (SSR): список приходит в HTML, обновление —
 * `refresh()`. Пустое состояние — приглашение с тем же действием, что и главная
 * кнопка: «Новое занятие».
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Заголовок вкладки: «Раздел · бренд». Бренд не хардкодим — в проде он
 * настраивается (`BRAND_TITLE`) и приходит из `useBranding()`.
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Занятия · ${brandTitle.value}`) });

const api = useApi();

const profileOpen = ref(false);
const creating = ref(false);
const createError = ref<string | null>(null);

const { data, status, refresh, error: fetchError } = await useAsyncData<ChatSessionList>(
  'chat-sessions',
  () => api.request<ChatSessionList>('/sessions'),
  { default: emptySessionList },
);

const sessions = computed<ChatSessionSummary[]>(() => data.value?.items ?? []);

/** Скелетон — только на первой загрузке. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить занятия';
});

/** Дата занятия: когда реально говорили (обновляется каждой репликой). */
const sessionDate = (session: ChatSessionSummary) => formatDateTime(session.occurredAt);

/** «Новое занятие»: создаём и сразу переходим в него. */
async function createSession(): Promise<void> {
  if (creating.value) return;
  creating.value = true;
  createError.value = null;
  try {
    const session = await api.request<ChatSessionSummary>('/sessions', {
      method: 'POST',
      body: {},
    });
    await navigateTo(`/chat/${session.id}`);
  } catch (e: any) {
    createError.value = e?.data?.message || 'Не удалось начать занятие — проверьте соединение';
  } finally {
    creating.value = false;
  }
}

async function reload(): Promise<void> {
  await refresh();
}
</script>

<template>
  <!-- Ритм DESIGN.md §4: описание → 16px (space-y-4) → контент. Название раздела
       живёт в шапке оболочки, в контенте остаётся только скрытый `h1`. -->
  <div class="w-full space-y-4">
    <!-- Один `h1` раздела, визуально скрытый; первый видимый текст — описание.
         Кнопки действий выровнены по описанию (items-start), а не по заголовку. -->
    <header>
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h1 class="sr-only">Занятия</h1>
          <p class="max-w-xl text-sm text-muted">
            Разговор с репетитором текстом: он знает ваш уровень, цели и частые ошибки,
            поэтому новое занятие продолжает прошлое, а не начинается с нуля.
          </p>
        </div>

        <!--
          `shrink-0` держит кнопки в строку с описанием на широком экране, но на
          390 две кнопки («Настройки профиля» + «Новое занятие») в сумме шире
          колонки — без `max-w-full` группа вылезала на 6px и давала
          горизонтальный скролл `<main>`. `max-w-full` разрешает перенос внутри
          группы (`flex-wrap`), ширину колонки не трогает.
        -->
        <div class="flex max-w-full shrink-0 flex-wrap items-center gap-2">
          <UButton
            color="neutral"
            variant="outline"
            size="lg"
            icon="i-lucide-settings-2"
            @click="profileOpen = true"
          >
            Настройки профиля
          </UButton>
          <UButton size="lg" icon="i-lucide-plus" :loading="creating" @click="createSession">
            Новое занятие
          </UButton>
        </div>
      </div>
    </header>

    <UAlert
      v-if="createError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Занятие не началось"
      :description="createError"
      role="alert"
    />

    <UAlert
      v-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Занятия не загрузились"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: reload },
      ]"
    />

    <!-- Загрузка: скелетоны той же формы, что и строки списка -->
    <div v-if="!loaded && !loadError" class="space-y-2">
      <USkeleton v-for="i in 3" :key="i" class="h-18 rounded-xl" />
    </div>

    <!-- Пусто: приглашение начать -->
    <UCard v-else-if="sessions.length === 0 && !loadError" :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-message-circle" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">Начнём: расскажите, что хотите отработать</p>
      <p class="mx-auto mt-1 max-w-sm text-sm text-muted">
        Грамматика, разговорная практика, подготовка к экзамену — пишите по-английски,
        репетитор ответит и разберёт ошибки.
      </p>
      <UButton class="mt-4" size="lg" icon="i-lucide-plus" :loading="creating" @click="createSession">
        Новое занятие
      </UButton>
    </UCard>

    <div v-else class="space-y-2">
      <div class="flex items-center justify-between">
        <p class="text-xs uppercase tracking-wider text-muted">История</p>
        <p class="text-xs text-muted">{{ sessions.length }}</p>
      </div>

      <ul class="space-y-2">
        <li
          v-for="session in sessions"
          :key="session.id"
          class="surface-panel flex flex-wrap items-center gap-3 p-4"
        >
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-highlighted">{{ session.title }}</p>
            <p class="mt-1 text-xs text-muted">
              {{ sessionDate(session) }} · {{ messagesCountLabel(session.messageCount) }}
            </p>
          </div>

          <UButton
            :to="`/chat/${session.id}`"
            color="neutral"
            variant="outline"
            size="lg"
            icon="i-lucide-arrow-right"
            :aria-label="`Продолжить занятие «${session.title}»`"
          >
            Продолжить
          </UButton>
        </li>
      </ul>
    </div>

    <ChatProfilePanel v-model:open="profileOpen" />
  </div>
</template>
