<script setup lang="ts">
/**
 * «Сегодня» → приветствие: одна строка с действиями (макет `/preview`).
 *
 * Панель, а не карточка: метка «Сегодня», заголовок страницы (`h1`) и короткая
 * сводка дня. Справа — два действия: «Продолжить» (акцент, ведёт в последнее
 * занятие или в занятия) и «Карточки» (нейтральная, на телефоне скрыта — низкая
 * строка не должна переноситься в три ряда).
 *
 * Текст собирается на странице (`greeting`/`subtitle`): компонент не знает ни про
 * время суток, ни про счётчики — только раскладку.
 */
defineProps<{
  /** «Доброе утро, Alex» — час суток посчитан по серверному payload. */
  greeting: string;
  /** «24 слова к повторению, в плане — повторение карточек». */
  subtitle: string;
  /** Куда ведёт «Продолжить»: последнее занятие или `/chat`. */
  continueTo: string;
}>();
</script>

<template>
  <section class="surface-panel shrink-0 px-4 py-3.5 sm:px-5 short:py-2.5">
    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div class="min-w-0">
        <p class="text-xs tracking-wider text-muted uppercase">Сегодня</p>
        <h1 class="mt-0.5 text-xl font-semibold tracking-tight text-highlighted short:text-lg">
          {{ greeting }}
        </h1>
        <p class="mt-1 text-sm text-muted short:hidden">{{ subtitle }}</p>
      </div>

      <div class="flex items-center gap-2">
        <UButton :to="continueTo" icon="i-lucide-play" class="max-lg:min-h-9">Продолжить</UButton>
        <UButton
          to="/cards"
          icon="i-lucide-layers"
          color="neutral"
          variant="outline"
          class="max-sm:hidden max-lg:min-h-9"
        >
          Карточки
        </UButton>
      </div>
    </div>
  </section>
</template>
