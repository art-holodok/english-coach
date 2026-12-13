<script setup lang="ts">
import {
  ESSAY_STATUS_COLORS,
  ESSAY_STATUS_ICONS,
  ESSAY_STATUS_LABELS,
  type EssayStatus,
} from '~/utils/essays';

/**
 * Статус сочинения — слово + иконка, а не код (`DESIGN.md` §5, D29).
 *
 * Один компонент на список и на экран сочинения: иначе два места начнут
 * подписывать один статус по-разному. Цвет и подпись берутся из `utils/essays.ts`
 * — там же, где их читает остальной экран.
 */
defineProps<{ status: EssayStatus }>();
</script>

<template>
  <UBadge
    :color="ESSAY_STATUS_COLORS[status]"
    variant="outline"
    size="sm"
    :icon="ESSAY_STATUS_ICONS[status]"
  >
    {{ ESSAY_STATUS_LABELS[status] }}
  </UBadge>
</template>
