<script setup lang="ts">
import {
  scenarioAttemptsLabel,
  scenarioCountsLabel,
  type ScenarioSummary,
} from '~/utils/scenario';

/**
 * Карточка сценария в секции «Сценарии» на `/exercises`.
 *
 * Строка-ссылка на `/exercises/scenario/:id`: название, описание (одной
 * строкой), счётчики пунктов/чанков и попытки. Удаление — отдельная иконка
 * справа (подтверждение спрашивает страница в `UModal`).
 */
defineProps<{ scenario: ScenarioSummary }>();

const emit = defineEmits<{ delete: [scenario: ScenarioSummary] }>();
</script>

<template>
  <li class="surface-row flex items-center gap-1 pr-1">
    <NuxtLink
      :to="`/exercises/scenario/${scenario.id}`"
      class="surface-hover flex min-w-0 flex-1 items-start gap-3 rounded-[var(--radius-row)] px-3 py-3 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none sm:px-4"
    >
      <span class="min-w-0 flex-1 space-y-1">
        <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class="text-base font-medium break-words text-highlighted">
            {{ scenario.title || 'Сценарий без названия' }}
          </span>
          <UBadge color="primary" variant="outline">Сценарий</UBadge>
        </span>

        <span v-if="scenario.description" class="line-clamp-2 block text-sm break-words text-muted">
          {{ scenario.description }}
        </span>

        <span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <span>{{ scenarioCountsLabel(scenario.itemsCount, scenario.chunksCount) }}</span>
          <span>{{ scenarioAttemptsLabel(scenario.attemptsCount, scenario.bestPercent) }}</span>
        </span>
      </span>

      <UIcon
        name="i-lucide-chevron-right"
        class="size-4 shrink-0 self-center text-muted"
        aria-hidden="true"
      />
    </NuxtLink>

    <UButton
      color="error"
      variant="ghost"
      size="lg"
      icon="i-lucide-trash-2"
      :aria-label="`Удалить сценарий «${scenario.title || 'без названия'}»`"
      @click="emit('delete', scenario)"
    />
  </li>
</template>
