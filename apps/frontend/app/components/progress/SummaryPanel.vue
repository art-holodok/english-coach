<script setup lang="ts">
import type { ProgressOverview } from '~/utils/progress';
import { per100ErrorsLabel, weeklyFocusLine } from '~/utils/progress';

/**
 * Сводка прогресса: три навыка, строка недели и счётчики.
 *
 * Что здесь важно по D29: числа — производные, их не вводят руками. Поэтому
 * рядом с каждым навыком стоит только изменение за месяц («+3» или «—»), без
 * оценок и без «до/после» с восклицательными знаками. Уровень показывается
 * здесь, а не в чате: статистика — по запросу, а не на каждом экране.
 *
 * Три числа навыков (0..100) — это шкала, а не процент выполнения: полоса
 * показывает «где я на шкале», подпись говорит словами.
 */
const props = defineProps<{ overview: ProgressOverview }>();

const skills = computed(() => [
  {
    key: 'grammar' as const,
    label: 'Грамматика',
    value: props.overview.level.grammar,
    change: props.overview.level.change.grammar,
    hint: 'Артикли, времена, порядок слов',
  },
  {
    key: 'vocabulary' as const,
    label: 'Лексика',
    value: props.overview.level.vocabulary,
    change: props.overview.level.change.vocabulary,
    hint: 'Словосочетания, фразовые глаголы',
  },
  {
    key: 'writing' as const,
    label: 'Письмо',
    value: props.overview.level.writing,
    change: props.overview.level.change.writing,
    hint: 'Плотность ошибок в своих текстах',
  },
]);

/** Тема недели: первая в фокусе (той же строкой, что в acceptance criteria). */
const weekTopic = computed(() => props.overview.topics[0]);
const weekLine = computed(() => weeklyFocusLine(weekTopic.value));

/** Пояснение к недельной частоте: «2,3 ошибки на 100 слов за месяц — это частота…». */
const weekErrorsLine = computed(() => {
  const value = weekTopic.value?.per100Words;
  if (value === null || value === undefined) return null;
  return `${per100ErrorsLabel(value)} за месяц — это частота, а не количество: больше текста не делает картину хуже.`;
});

/** Подпись изменения за месяц: «+3 за месяц», «−2 за месяц», «—». */
function changeLabel(change: number | null): string {
  if (change === null || !Number.isFinite(change)) return '—';
  if (change === 0) return 'без изменений';
  return `${change > 0 ? '+' : '−'}${Math.abs(change)} за месяц`;
}

/** Цвет подписи изменения: рост — акцент, падение — нейтрально, не «красная двойка». */
function changeColor(change: number | null): 'primary' | 'neutral' {
  return change !== null && change > 0 ? 'primary' : 'neutral';
}

const counters = computed(() => [
  { label: 'Занятий', value: props.overview.totals.sessions, icon: 'i-lucide-message-circle' },
  { label: 'Слов в словаре', value: props.overview.totals.lexemes, icon: 'i-lucide-library-big' },
  { label: 'Ошибок за неделю', value: props.overview.totals.weekEvents, icon: 'i-lucide-list-checks' },
]);
</script>

<template>
  <section class="space-y-3" aria-labelledby="progress-summary-title">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="progress-summary-title" class="text-base font-medium text-highlighted">
        Навыки и активность
      </h2>
      <p class="text-sm text-muted">
        Окно {{ overview.windowDays }} дней, нормировка на 100 слов письма
      </p>
    </div>

    <div class="grid gap-3 sm:grid-cols-3">
      <div
        v-for="skill in skills"
        :key="skill.key"
        class="surface-panel p-4"
      >
        <p class="text-xs uppercase tracking-wider text-muted">{{ skill.label }}</p>
        <p class="mt-1 flex items-baseline gap-2">
          <span class="text-2xl font-semibold tabular-nums text-highlighted">{{ skill.value }}</span>
          <span class="text-sm text-muted">из 100</span>
        </p>
        <UProgress
          class="mt-2"
          :model-value="skill.value"
          :max="100"
          size="sm"
          :aria-label="`${skill.label}: ${skill.value} из 100`"
        />
        <p class="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <!--
            Изменение — не "мягкая" плашка (`variant="subtle"` — полупрозрачная
            подложка `bg-primary/10`): на панели в тёмной теме акцентный текст на
            такой подложке даёт 4.2:1 и axe валит контраст. `outline` — тот же
            акцент без заливки — проходит в обеих темах.
          -->
          <UBadge :color="changeColor(skill.change)" variant="outline">
            {{ changeLabel(skill.change) }}
          </UBadge>
          <span class="text-muted">{{ skill.hint }}</span>
        </p>
      </div>
    </div>

    <div class="surface-panel p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm text-highlighted">
          <template v-if="weekLine">{{ weekLine }}</template>
          <template v-else>На этой неделе тем для сравнения ещё нет</template>
        </p>
        <UBadge v-if="overview.level.overall" color="neutral" variant="subtle">
          Уровень: {{ overview.level.overall }}
        </UBadge>
        <UBadge v-else color="neutral" variant="subtle">Уровень определится сам</UBadge>
      </div>

      <dl class="mt-3 grid grid-cols-3 gap-2">
        <div v-for="counter in counters" :key="counter.label" class="text-center">
          <dt class="text-sm text-muted">{{ counter.label }}</dt>
          <dd class="mt-0.5 flex items-center justify-center gap-1 text-lg font-medium tabular-nums text-highlighted">
            <UIcon :name="counter.icon" class="size-4 text-muted" aria-hidden="true" />
            {{ counter.value }}
          </dd>
        </div>
      </dl>
      <p v-if="weekErrorsLine" class="mt-2 text-sm text-muted">
        {{ weekErrorsLine }}
      </p>
    </div>
  </section>
</template>
