<script setup lang="ts">
import type { PaletteGroup } from '~/utils/app-nav';

/**
 * AppCommandPalette — палитра команд (Cmd+K / Ctrl+K).
 *
 * Обёртка над `UCommandPalette`: сам список групп и действия собирает оболочка
 * (`layouts/app.vue`), здесь только модальное окно Nuxt UI. Открытие и закрытие
 * с клавиатуры (стрелки, Enter, Esc) и возврат фокуса на прежний элемент — работа
 * компонентов Nuxt UI (в модальном окне есть фокус-ловушка).
 */
defineProps<{
  groups: PaletteGroup[];
}>();

/** Открытость окна — `v-model:open` из оболочки. */
const open = defineModel<boolean>('open', { default: false });
</script>

<template>
  <UModal v-model:open="open" :ui="{ content: 'p-0 sm:max-w-xl' }">
    <!-- Заголовок нужен диалогу как доступное имя; визуально он скрыт -->
    <template #title>Команды приложения</template>

    <template #content>
      <UCommandPalette
        class="max-h-[70dvh]"
        :groups="groups"
        placeholder="Раздел или действие"
        :close="true"
        @update:open="open = false"
      />
    </template>
  </UModal>
</template>
