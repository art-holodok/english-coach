<script setup lang="ts">
/**
 * Шапка вложенного экрана — одна на всё приложение (`DESIGN.md` §5).
 *
 * Слева стрелка «назад» (ghost, 36×36, доступное имя — что именно за список),
 * затем имя сущности (`h1` 20px: книга, занятие, тема, упражнение) и строка
 * фактов под ним (`text-sm`, 14px). Справа — действия экрана, ниже — описание
 * одной строкой-абзацем.
 *
 * Смысл компонента: у восьми экранов одна и та же геометрия шапки. Пока она
 * собиралась в каждом файле отдельно, «Отработка» отрастала `h1` 24px, а
 * читалка — 20px без `sm:`; теперь размер и ритм правятся здесь.
 */
defineProps<{
  /** Куда ведёт стрелка «назад». */
  to: string;
  /** Доступное имя кнопки «назад»: «К списку сочинений», «К списку упражнений»… */
  backLabel: string;
  /** Имя сущности — видимый `h1` (20px). */
  title: string;
  /** Обрезать длинное имя в одну строку (занятие, книга). */
  truncate?: boolean;
}>();
</script>

<template>
  <header class="space-y-2">
    <div class="flex items-start gap-2">
      <UButton
        :to="to"
        color="neutral"
        variant="ghost"
        size="lg"
        icon="i-lucide-arrow-left"
        :aria-label="backLabel"
      />

      <div class="min-w-0 flex-1">
        <slot name="eyebrow" />

        <h1
          class="text-lg font-semibold tracking-tight text-highlighted sm:text-xl"
          :class="truncate ? 'truncate' : ''"
        >
          {{ title }}
        </h1>

        <div
          v-if="$slots.meta"
          class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted"
        >
          <slot name="meta" />
        </div>
      </div>

      <slot name="actions" />
    </div>

    <slot />
  </header>
</template>
