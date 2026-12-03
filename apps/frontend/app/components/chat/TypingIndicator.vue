<script setup lang="ts">
/**
 * Индикатор «печатает» — пока модель не прислала первый токен.
 *
 * Три точки и подпись: без подписи точка в точке не читается ни глазами, ни
 * диктором. `role="status"` сообщает состояние доступным технологиям, а
 * `motion-reduce:animate-none` уважает настройку «меньше движения».
 */
</script>

<template>
  <p class="flex items-center gap-2 text-xs text-muted" role="status">
    <span class="flex items-center gap-1" aria-hidden="true">
      <span
        v-for="i in 3"
        :key="i"
        class="size-1.5 animate-bounce rounded-full bg-current motion-reduce:animate-none"
        :style="{ animationDelay: `${(i - 1) * 130}ms` }"
      />
    </span>
    Репетитор печатает…
  </p>
</template>
