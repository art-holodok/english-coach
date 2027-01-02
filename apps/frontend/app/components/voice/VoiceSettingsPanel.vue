<script setup lang="ts">
import {
  STOP_WORDS_MAX,
  VOICE_TEXTS,
  formatStopWordsText,
  normalizeStopWords,
  parseStopWordsText,
  stopWordsError,
} from '~/utils/speech';

/**
 * Панель «Настройки голоса» (задача 12.3, D24): стоп-слова голосового режима.
 *
 * Открывается с экрана голосового режима (до старта и во время него) и
 * сохраняется в `settings.speech.stopWords` частичным `PATCH /api/settings`
 * (скорость речи не трогает). Textarea — фразы через запятую; на сервер уходит
 * уже разобранный массив. Правила те же, что у сервера: ≤20 фраз, каждая
 * ≤40 символов; пустой список разрешён («только ручной тап»). Ошибка
 * показывается русским текстом, введённое не теряется.
 */
const open = defineModel<boolean>('open', { default: false });

const props = defineProps<{
  /** Текущие стоп-слова из настроек. */
  stopWords: string[];
}>();

const emit = defineEmits<{ saved: [stopWords: string[]] }>();

const api = useApi();

const draftText = ref('');
const saving = ref(false);
const error = ref<string | null>(null);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    draftText.value = formatStopWordsText(props.stopWords);
    error.value = null;
  },
  { immediate: true },
);

const draftPhrases = computed(() => parseStopWordsText(draftText.value));
const validationError = computed(() => stopWordsError(draftPhrases.value));
const initialKey = computed(() => JSON.stringify(normalizeStopWords(props.stopWords)));
const changed = computed(() => JSON.stringify(draftPhrases.value) !== initialKey.value);
const countLabel = computed(() => `${draftPhrases.value.length} из ${STOP_WORDS_MAX}`);

async function save(): Promise<void> {
  if (saving.value || validationError.value) return;
  saving.value = true;
  error.value = null;
  try {
    const result = await api.request<{ speech?: { stopWords?: string[] } }>('/settings', {
      method: 'PATCH',
      body: { speech: { stopWords: draftPhrases.value } },
    });
    const saved = normalizeStopWords(result?.speech?.stopWords ?? draftPhrases.value);
    emit('saved', saved);
    open.value = false;
  } catch (e: any) {
    error.value = e?.data?.message || VOICE_TEXTS.saveError;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <USlideover
    v-model:open="open"
    :title="VOICE_TEXTS.settings"
    :description="VOICE_TEXTS.settingsDescription"
    :close="{ size: 'lg' }"
  >
    <template #body>
      <form class="space-y-4" @submit.prevent="save">
        <UFormField
          :label="VOICE_TEXTS.stopWordsLabel"
          :hint="countLabel"
          :error="validationError || undefined"
        >
          <UTextarea
            v-model="draftText"
            :rows="4"
            size="lg"
            class="w-full"
            :placeholder="VOICE_TEXTS.stopWordsPlaceholder"
            :aria-label="VOICE_TEXTS.stopWordsLabel"
          />
        </UFormField>

        <p class="text-sm text-muted">
          Когда в реплике звучит любая из фраз, запись останавливается сама, а фраза не попадает
          в текст. Пустое поле — стоп-слов нет, реплику завершает только тап по кругу.
        </p>

        <UAlert
          v-if="error"
          color="error"
          variant="outline"
          icon="i-lucide-circle-alert"
          title="Не сохранилось"
          :description="error"
          role="alert"
        />

        <UButton
          type="submit"
          block
          size="lg"
          icon="i-lucide-check"
          :loading="saving"
          :disabled="!changed || Boolean(validationError)"
        >
          {{ VOICE_TEXTS.save }}
        </UButton>
      </form>
    </template>
  </USlideover>
</template>
