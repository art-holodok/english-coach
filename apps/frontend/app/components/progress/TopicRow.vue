<script setup lang="ts">
import type { ProgressTopic } from '~/utils/progress';
import {
  TOPIC_STATUS_ICONS,
  TOPIC_STATUS_LABELS,
  formatPer100,
  statusColor,
  trendIcon,
  trendLabel,
} from '~/utils/progress';

/**
 * Строка темы на экране «Прогресс».
 *
 * Что видно: подпись темы, статус словом (проблема / улучшается / закрыто),
 * частота «на 100 слов» и тренд со спарклайном. Тема «в фокусе» выделена
 * рамкой акцента — без красного и без оценок: D29 требует не «кричать» о слабых
 * местах, а показывать работу.
 *
 * Вся строка — одна кнопка (открывает примеры), справа отдельная кнопка
 * «Отработать»: два действия рядом, но с разным весом, поэтому основное —
 * `primary`, второстепенное — `neutral outline`.
 */
const props = defineProps<{
  topic: ProgressTopic;
  /** Тема в фокусе (первая-вторая): рамка акцента. */
  focused?: boolean;
  /** Раскрыта ли деталь с примерами. */
  expanded?: boolean;
}>();

const emit = defineEmits<{ toggle: [] }>();

const isFocused = computed(() => Boolean(props.focused));
const drillLink = computed(() => `/progress/drill/${props.topic.code}`);
</script>

<template>
  <div
    class="surface-row"
    :class="isFocused ? 'border-primary' : ''"
  >
    <div class="flex items-start gap-2 px-3 py-3 sm:px-4">
      <button
        type="button"
        class="flex min-w-0 flex-1 items-start gap-3 rounded-[var(--radius-row)] text-left focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
        :aria-expanded="expanded"
        @click="emit('toggle')"
      >
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="min-w-0 truncate text-base font-medium text-highlighted">
              {{ topic.labelRu }}
            </span>
            <UBadge :color="statusColor(topic.status)" variant="subtle">
              <UIcon :name="TOPIC_STATUS_ICONS[topic.status]" class="size-3.5" />
              {{ TOPIC_STATUS_LABELS[topic.status] }}
            </UBadge>
            <UBadge v-if="isFocused" color="primary" variant="soft">в фокусе</UBadge>
          </div>

          <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <span class="tabular-nums">{{ formatPer100(topic.per100Words) }} на 100 слов</span>
            <span aria-hidden="true">·</span>
            <span class="inline-flex items-center gap-1">
              <UIcon :name="trendIcon(topic.trend)" class="size-3.5" aria-hidden="true" />
              {{ trendLabel(topic) }}
            </span>
            <span aria-hidden="true">·</span>
            <span>событий за месяц: {{ topic.events }}</span>
          </p>
        </div>

        <div class="w-24 shrink-0 self-center sm:w-32">
          <ProgressSparkline
            :values="topic.sparkline"
            :label="`${topic.labelRu}: частота ошибок за восемь недель`"
          />
        </div>
      </button>

      <UButton
        :to="drillLink"
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-timer"
        class="shrink-0"
        :aria-label="`Отработать тему «${topic.labelRu}» пять минут`"
      >
        <!-- На мобильном кнопка иконочная (имя задаёт `aria-label`), с sm — с подписью.
             Поэтому `hidden sm:inline`, а не визуально-скрытый бокс 1×1: тот абсолютно
             позиционирован без позиционированного предка, уходит в начальный содержащий блок и
             раздувает scrollHeight за пределы `overflow-y-auto` у `<main>` (критерий 4). -->
        <span class="hidden sm:inline">Отработать</span>
      </UButton>
    </div>
  </div>
</template>
