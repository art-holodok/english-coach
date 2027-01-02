<script setup lang="ts">
import { TTS_TEXTS } from '~/utils/speech';

/**
 * Переключатель «Озвучка» в шапке занятия (задача 12.2, D24).
 *
 * Иконка-динамик 36×36: включён — `primary`/`soft` и звучащий динамик,
 * выключен — `neutral`/`outline` и перечёркнутый. Значение хранится в
 * `localStorage` устройства (`useSpeechOutput`), а не в БД: это личное
 * предпочтение «слушать ответы на этом устройстве». Состояние видно не только
 * цветом: `aria-pressed` и подпись в `title`.
 */
const props = withDefaults(
  defineProps<{
    enabled?: boolean;
  }>(),
  { enabled: false },
);

const emit = defineEmits<{ toggle: [] }>();
</script>

<template>
  <UButton
    :color="enabled ? 'primary' : 'neutral'"
    :variant="enabled ? 'soft' : 'outline'"
    size="lg"
    square
    :icon="enabled ? 'i-lucide-volume-2' : 'i-lucide-volume-x'"
    :aria-pressed="enabled"
    :aria-label="TTS_TEXTS.label"
    :title="enabled ? TTS_TEXTS.enabled : TTS_TEXTS.disabled"
    @click="emit('toggle')"
  />
</template>
