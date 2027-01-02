<script setup lang="ts">
import { TTS_TEXTS, type SpeechOutputPhase } from '~/utils/speech';

/**
 * Кнопка «Озвучить» у сообщения репетитора (задача 12.2, D24).
 *
 * 36×36 (`size="lg" square`) с доступным именем: в тишине — «Озвучить»,
 * пока грузится wav — «Загрузка озвучки» + спиннер, во время игры —
 * «Остановить озвучку» (повторный клик останавливает). Кнопка презентационная:
 * состояние и действие приходят от страницы/композабла `useSpeechOutput`.
 */
const props = withDefaults(
  defineProps<{
    state?: SpeechOutputPhase;
  }>(),
  { state: 'idle' },
);

const emit = defineEmits<{ click: [] }>();

const playing = computed(() => props.state === 'playing');
const loading = computed(() => props.state === 'loading');
const label = computed(() => {
  if (playing.value) return TTS_TEXTS.stop;
  if (loading.value) return TTS_TEXTS.loading;
  return TTS_TEXTS.speak;
});
</script>

<template>
  <UButton
    :color="playing ? 'primary' : 'neutral'"
    :variant="playing ? 'soft' : 'outline'"
    size="lg"
    square
    :icon="playing ? 'i-lucide-square' : 'i-lucide-volume-2'"
    :loading="loading"
    :aria-label="label"
    :aria-pressed="playing"
    :aria-busy="loading"
    :title="label"
    @click="emit('click')"
  />
</template>
