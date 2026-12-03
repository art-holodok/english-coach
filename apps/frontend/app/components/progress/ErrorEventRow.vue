<script setup lang="ts">
import { sourceLabel } from '~/utils/progress';
import { formatDateTime } from '~/utils/datetime';

/**
 * Пример ошибки из журнала: «как было → как надо», дата и источник.
 *
 * Ошибка — не приговор, а рабочий материал: поэтому «было» зачёркнуто, а «стало»
 * выделено обычным текстом. Источник («занятие», «повторение», «сочинение»,
 * «отработка») подписан словом, а не кодом `chat`/`review` — коды остаются в API.
 *
 * Компонент используется в детали темы и на витрине `/design`, чтобы вид примера
 * был один и тот же (`DESIGN.md` §1).
 */
defineProps<{
  excerpt: string;
  correction: string;
  source: string;
  createdAt: string;
}>();
</script>

<template>
  <div class="rounded-lg border border-default bg-default p-3">
    <p class="text-sm text-muted line-through decoration-1">{{ excerpt }}</p>
    <p class="mt-1 text-sm text-highlighted">{{ correction }}</p>
    <p class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
      <span>{{ formatDateTime(createdAt) }}</span>
      <span aria-hidden="true">·</span>
      <UBadge color="neutral" variant="subtle" size="sm">{{ sourceLabel(source) }}</UBadge>
    </p>
  </div>
</template>
