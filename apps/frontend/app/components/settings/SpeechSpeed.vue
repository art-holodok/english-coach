<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import type { AppSettings } from '~/utils/cards';
import {
  TTS_SPEED_DEFAULT,
  TTS_SPEED_MAX,
  TTS_SPEED_MIN,
  TTS_SPEED_STEP,
  TTS_TEXTS,
  formatTtsSpeed,
  normalizeTtsSpeed,
} from '~/utils/speech';

/**
 * Блок «Голос» на `/settings`: скорость озвучки ответов репетитора
 * (задача 12.2, D24).
 *
 * Ползунок 0.7–1.3 с шагом 0.05 (дефолт 1.0). Значение сохраняется на сервере
 * (`settings.speech.ttsSpeed`) одной кнопкой — как лимит карточек и модели:
 * скорость меняют редко, а «сохранилось на каждое движение ползунка» шлёт
 * десяток PATCH. `PATCH` частичный: остальные разделы настроек не трогаются.
 * Скорость уезжает в `POST /api/speech/tts` как `speed`; Piper получает
 * `--length-scale = 1 / speed`.
 */
const props = defineProps<{
  /** Текущая скорость с сервера (0.7..1.3). */
  ttsSpeed: number;
}>();

const emit = defineEmits<{ saved: [settings: AppSettings] }>();

const api = useApi();

const draft = ref(normalizeTtsSpeed(props.ttsSpeed, TTS_SPEED_DEFAULT));
const saving = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.ttsSpeed,
  (value) => {
    draft.value = normalizeTtsSpeed(value, TTS_SPEED_DEFAULT);
  },
);

/** Значение после шага ползунка — округлённое до сотых. */
const rounded = computed(() => Math.round(Number(draft.value) * 100) / 100);
const changed = computed(() => rounded.value !== normalizeTtsSpeed(props.ttsSpeed));

async function save(): Promise<void> {
  if (!changed.value || saving.value) return;

  saving.value = true;
  error.value = null;
  try {
    const result = await api.request<AppSettings>('/settings', {
      method: 'PATCH',
      body: { speech: { ttsSpeed: rounded.value } },
    });
    emit('saved', result);
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось сохранить скорость — проверьте соединение';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="max-w-xl space-y-3">
    <div class="flex items-baseline justify-between gap-2">
      <p class="text-sm text-highlighted">{{ TTS_TEXTS.speedLabel }}</p>
      <span class="text-sm font-medium tabular-nums text-highlighted">
        {{ formatTtsSpeed(rounded) }}
      </span>
    </div>

    <USlider
      v-model="draft"
      :min="TTS_SPEED_MIN"
      :max="TTS_SPEED_MAX"
      :step="TTS_SPEED_STEP"
      :aria-label="TTS_TEXTS.speedLabel"
    />

    <p class="text-sm text-muted">
      {{ TTS_SPEED_MIN }} — медленнее, {{ TTS_SPEED_MAX }} — быстрее; обычный темп —
      {{ TTS_SPEED_DEFAULT.toFixed(1) }}. Значение общее для всех устройств.
    </p>

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        size="md"
        class="max-lg:min-h-9"
        icon="i-lucide-check"
        label="Сохранить скорость"
        :loading="saving"
        :disabled="!changed"
        @click="save"
      />
      <span class="text-sm text-muted">Применяется к кнопке «Озвучить» и автоозвучке.</span>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Не сохранилось"
      :description="error"
      role="alert"
    />
  </div>
</template>
