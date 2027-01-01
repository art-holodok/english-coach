<script setup lang="ts">
import { SPEECH_ERROR_TEXTS, formatSpeechDuration, type SpeechPhase } from '~/utils/speech';

/**
 * Кнопка микрофона для композера (задача 12.1, D24).
 *
 * 36×36 рядом с полем ввода, доступное имя — «Голосовой ввод». Состояние
 * «слушает» видно не только цветом: пульсирующая точка, подпись «Слушаю» и
 * таймер длительности. Пока идёт запрос доступа или распознавание — подпись
 * состояния и спиннер на кнопке. Ошибку показывает композер (`UAlert` +
 * «Повторить»); в состоянии `error` кнопка сама получает иконку предупреждения.
 *
 * Витрина `/design` использует компонент с моковыми состояниями (без записи).
 */
const props = withDefaults(
  defineProps<{
    state?: SpeechPhase;
    seconds?: number;
    disabled?: boolean;
    supported?: boolean;
  }>(),
  { state: 'idle', seconds: 0, disabled: false, supported: true },
);

const emit = defineEmits<{ toggle: [] }>();

const recording = computed(() => props.state === 'recording');
const busy = computed(
  () => props.state === 'requesting' || props.state === 'transcribing',
);
const icon = computed(() => {
  if (recording.value) return 'i-lucide-square';
  if (props.state === 'error') return 'i-lucide-circle-alert';
  return 'i-lucide-mic';
});
const title = computed(() => {
  if (!props.supported) return SPEECH_ERROR_TEXTS.unsupported;
  if (recording.value) return 'Остановить запись';
  if (props.state === 'error') return 'Повторить запись';
  return SPEECH_ERROR_TEXTS.label;
});
</script>

<template>
  <div class="flex items-center gap-2">
    <span
      v-if="recording"
      class="flex items-center gap-1.5 text-sm text-error whitespace-nowrap"
      role="status"
    >
      <span class="size-2 animate-pulse rounded-full bg-error" aria-hidden="true" />
      {{ SPEECH_ERROR_TEXTS.listening }} {{ formatSpeechDuration(seconds) }}
    </span>
    <span
      v-else-if="state === 'transcribing'"
      class="text-sm text-muted whitespace-nowrap"
      role="status"
    >
      {{ SPEECH_ERROR_TEXTS.transcribing }}
    </span>
    <span
      v-else-if="state === 'requesting'"
      class="hidden text-sm text-muted whitespace-nowrap sm:inline"
      role="status"
    >
      {{ SPEECH_ERROR_TEXTS.requesting }}
    </span>

    <UButton
      :color="recording || state === 'error' ? 'error' : 'neutral'"
      :variant="recording ? 'soft' : 'outline'"
      size="lg"
      square
      :icon="icon"
      :loading="busy"
      :disabled="disabled || !supported"
      :aria-label="SPEECH_ERROR_TEXTS.label"
      :aria-pressed="recording"
      :title="title"
      @click="emit('toggle')"
    />
  </div>
</template>
