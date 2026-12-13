<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { emptyEssayList, type EssayList } from '~/utils/essays';

/**
 * /essays — сочинения: список и вход в новое.
 *
 * Зачем раздел: раньше сочинение можно было только «отправить на разбор» — текст
 * нигде не оставался, перечитать его или взять из него слова было нельзя. Теперь
 * это история владельца: тема, дата, статус разбора и сколько ошибок нашлось.
 *
 * Данные — один `useAsyncData` (SSR): список считает сервер (статус из задачи
 * разбора, число ошибок из журнала), клиент ничего не досчитывает. Список
 * открывается строкой-ссылкой на `/essays/:id`, где живёт текст и разбор.
 *
 * Пустое состояние — приглашение с действием («начните с темы от репетитора»), а
 * не пустой список: без текста экран должен объяснять, что здесь появится.
 *
 * Название и описание раздела — в шапке оболочки (`description` в
 * `utils/app-nav.ts`, правило `pages_single_title`): в контенте остаётся скрытый
 * `h1`, видимого абзаца-описания нет. Кнопка действия — отдельной строкой справа.
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/** Заголовок вкладки: «Раздел · бренд» — бренд из настроек, не хардкод. */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Сочинения · ${brandTitle.value}`) });

const api = useApi();
const router = useRouter();

const { data, status, refresh, error: fetchError } = await useAsyncData<EssayList>(
  'essays-list',
  () => api.request<EssayList>('/essays'),
  { default: emptyEssayList },
);

const items = computed(() => data.value?.items ?? []);
const total = computed(() => data.value?.total ?? 0);

/** Скелетон — только на первой загрузке: обновление не мигает. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить сочинения';
});

/** Диалог «Новое сочинение»: тема от репетитора или своя. */
const topicOpen = ref(false);

/**
 * Черновик создан — сразу на его экран: владелец пришёл писать, а не смотреть
 * список. Список обновится сам при возврате (`useAsyncData` без `immediate: false`
 * перечитывает данные на навигации).
 */
function onCreated(id: number): void {
  topicOpen.value = false;
  void router.push(`/essays/${id}`);
}
</script>

<template>
  <div class="w-full space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="sr-only">Сочинения</h1>
      <UButton
        class="ml-auto"
        size="lg"
        icon="i-lucide-plus"
        @click="topicOpen = true"
      >
        Новое сочинение
      </UButton>
    </header>

    <!-- Загрузка: скелетоны той же формы, что и строки списка -->
    <div v-if="!loaded && !loadError" class="space-y-2" aria-hidden="true">
      <USkeleton v-for="i in 4" :key="i" class="h-20 rounded-[var(--radius-row)]" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Сочинения не загрузились"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
      ]"
    />

    <!-- Пусто: приглашение и действие -->
    <UCard v-else-if="items.length === 0" :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-feather" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">Сочинений пока нет</p>
      <p class="mx-auto mt-1 max-w-sm text-sm text-muted">
        Напишите текст на заданную тему — репетитор предложит её по вашему уровню
        и разберёт ошибки. Из готового сочинения можно сразу взять слова в словарь.
      </p>
      <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
        <UButton size="lg" icon="i-lucide-sparkles" @click="topicOpen = true">
          Новое сочинение
        </UButton>
        <UButton
          to="/chat"
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-message-circle"
        >
          К занятиям
        </UButton>
      </div>
    </UCard>

    <template v-else>
      <ul class="space-y-2">
        <EssaysRow v-for="essay in items" :key="essay.id" :essay="essay" />
      </ul>

      <p v-if="total > items.length" class="text-sm text-muted">
        Показано {{ items.length }} из {{ total }} — самые свежие сверху.
      </p>
    </template>

    <EssaysTopicDialog v-model:open="topicOpen" @created="onCreated" />
  </div>
</template>
