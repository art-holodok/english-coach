<script setup lang="ts">
import type { ErrorEventList, ProgressTopic } from '~/utils/progress';
import { PERIOD_OPTIONS, periodToSinceDays } from '~/utils/progress';

/**
 * Деталь темы: свои примеры из журнала ошибок.
 *
 * Показывает «как было → как надо», дату и источник (занятие, повторение,
 * сочинение, отработка) — по ним видно, откуда тема взялась. Период
 * (неделя / месяц / всё время) считается **на сервере** (`sinceDays`): фильтр на
 * клиенте по `Date.now()` разошёлся бы между SSR и браузером.
 *
 * Данные — один `useAsyncData`, ключ которого включает тему и период: смена
 * фильтра — новый запрос, без `ref` + `watch`-копий состояния (`agents.md` §2).
 */
const props = defineProps<{
  topic: ProgressTopic;
}>();

/** Выбранный период — строка, как в `value` пунктов фильтра. */
const period = ref<string>('30');

const { data, status, error: fetchError, refresh } = await useAsyncData<ErrorEventList>(
  `progress-topic-errors:${props.topic.code}`,
  () =>
    useApi().request<ErrorEventList>('/progress/errors', {
      params: {
        topic: props.topic.code,
        limit: 20,
        ...(periodToSinceDays(period.value) ? { sinceDays: periodToSinceDays(period.value) } : {}),
      },
    }),
  { watch: [period], default: () => ({ items: [], total: 0, limit: 20, offset: 0 }) },
);

const items = computed(() => data.value?.items ?? []);
const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить примеры';
});
</script>

<template>
  <section
    class="space-y-3 rounded-xl border border-default bg-elevated p-4"
    :aria-label="`Примеры ошибок: ${topic.labelRu}`"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0">
        <h3 class="text-sm font-medium text-highlighted">Свои примеры</h3>
        <p class="text-xs text-muted">
          Из журнала занятий и повторений — с исправлением и датой.
        </p>
      </div>

      <UButton
        :to="`/progress/drill/${topic.code}`"
        size="lg"
        icon="i-lucide-timer"
        class="shrink-0"
      >
        Отработать 5 минут
      </UButton>
    </header>

    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Период примеров">
      <UButton
        v-for="option in PERIOD_OPTIONS"
        :key="option.value"
        size="lg"
        color="neutral"
        :variant="period === option.value ? 'soft' : 'ghost'"
        :aria-pressed="period === option.value"
        @click="period = option.value"
      >
        {{ option.label }}
      </UButton>
    </div>

    <div v-if="status === 'pending'" class="space-y-2">
      <USkeleton class="h-16 rounded-lg" />
      <USkeleton class="h-16 rounded-lg" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Примеры не загрузились"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
      ]"
    />

    <p v-else-if="items.length === 0" class="text-sm text-muted">
      За этот период примеров нет — это хороший знак: ошибка не повторялась.
    </p>

    <ul v-else class="space-y-2">
      <li v-for="item in items" :key="item.id">
        <ProgressErrorEventRow
          :excerpt="item.excerpt"
          :correction="item.correction"
          :source="item.source"
          :created-at="item.createdAt"
        />
      </li>
    </ul>
  </section>
</template>
