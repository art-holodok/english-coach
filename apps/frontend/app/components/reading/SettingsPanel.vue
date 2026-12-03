<script setup lang="ts">
import {
  READER_FONT_SIZES,
  READER_LINE_HEIGHTS,
  READER_WIDTHS,
  type ReaderPrefs,
} from '~/composables/useReaderPrefs';

/**
 * Панель настроек чтения: кегль, интерлиньяж, ширина колонки, засечки.
 *
 * Компонент не хранит состояние сам: значения приходят сверху (`prefs`), правка
 * уходит событием `update`. Так настройки живут в одном месте (cookie
 * `reading-prefs`, см. `useReaderPrefs`) и переживают перезагрузку и переход
 * между главами без мигания текста.
 */
const props = defineProps<{ prefs: ReaderPrefs }>();
const emit = defineEmits<{ update: [patch: Partial<ReaderPrefs>]; reset: [] }>();

const lineHeight = computed({
  get: () => props.prefs.lineHeight,
  set: (value: number) => emit('update', { lineHeight: Number(value) }),
});

const columnWidth = computed({
  get: () => props.prefs.width,
  set: (value: number) => emit('update', { width: Number(value) }),
});

const serif = computed({
  get: () => props.prefs.serif,
  set: (value: boolean) => emit('update', { serif: Boolean(value) }),
});

const isDefaultSize = (size: number) => props.prefs.fontSize === size;
</script>

<template>
  <div class="space-y-4">
    <div>
      <p class="mb-1.5 text-xs uppercase tracking-wider text-muted">Размер шрифта</p>
      <div class="flex flex-wrap gap-1" role="group" aria-label="Размер шрифта">
        <UButton
          v-for="size in READER_FONT_SIZES"
          :key="size"
          :color="isDefaultSize(size) ? 'primary' : 'neutral'"
          :variant="isDefaultSize(size) ? 'soft' : 'outline'"
          :aria-pressed="isDefaultSize(size)"
          :aria-label="`Размер шрифта ${size}`"
          class="w-9 justify-center"
          @click="emit('update', { fontSize: size })"
        >
          <span :style="{ fontSize: `${size}px`, lineHeight: '1' }">А</span>
        </UButton>
      </div>
    </div>

    <UFormField label="Межстрочный интервал" size="lg">
      <USelect v-model="lineHeight" :items="READER_LINE_HEIGHTS" class="w-full" />
    </UFormField>

    <UFormField label="Ширина колонки" size="lg">
      <USelect v-model="columnWidth" :items="READER_WIDTHS" class="w-full" />
    </UFormField>

    <!--
      Тап-таргет 36×36 (`DESIGN.md` §5): у свитча размер задаётся ui-слотами —
      высота трека h-9 (36), ширина w-12, «бегунок» size-5 с шагом перевода
      внутрь трека (52 - 20 = 32 = translate-x-6).
    -->
    <USwitch
      v-model="serif"
      label="Шрифт с засечками"
      description="Привычнее для длинного текста"
      size="lg"
      :ui="{
        base: 'h-9 w-12',
        container: 'h-5',
        thumb:
          'size-5 group-active/switch:w-6 data-[state=checked]:translate-x-6 data-[state=checked]:group-active/switch:translate-x-5',
      }"
    />

    <UButton
      color="neutral"
      variant="ghost"
      size="lg"
      icon="i-lucide-rotate-ccw"
      block
      @click="emit('reset')"
    >
      Сбросить настройки
    </UButton>
  </div>
</template>
