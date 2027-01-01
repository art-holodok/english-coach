<script setup lang="ts">
import { useSpeechRecorder } from '~/composables/useSpeechRecorder';
import { MESSAGE_MAX } from '~/utils/chat';
import { SPEECH_ERROR_TEXTS, appendSpeechText } from '~/utils/speech';

/**
 * Поле ввода занятия.
 *
 * Клавиатура как в мессенджерах: `Enter` — отправить, `Shift+Enter` — новая
 * строка (на телефоне добавление строки — обычная кнопка «ввод» на клавиатуре).
 * Рядом с кнопкой отправки — подсказка о клавишах: горячая клавиша обязана быть
 * видна (`DESIGN.md` §3).
 *
 * Во время стрима кнопка превращается в «Стоп»: отмена — такое же действие, как
 * отправка, и должна быть на том же месте, чтобы не искать её по экрану.
 * Поле при этом не блокируется полностью — текст следующей реплики можно
 * набрать, пока печатается ответ.
 *
 * Голосовой ввод (задача 12.1, D24): микрофон 36×36 рядом с полем. Запись идёт
 * до ручного стопа (автостопа нет), стоп → «Распознаю…» → `POST
 * /api/speech/transcriptions` → текст дописывается к набранному через пробел,
 * фокус возвращается в поле. Автоотправки нет — отправляет обычная кнопка.
 * Ошибка показывается алертом с «Повторить»; набранное и аудио не теряются.
 */
const model = defineModel<string>({ default: '' });

const props = withDefaults(
  defineProps<{
    /** Идёт стрим: показать «Стоп» вместо «Отправить». */
    streaming?: boolean;
    /** Поле недоступно (например, занятие удалено). */
    disabled?: boolean;
    /** Подсказка в пустом поле. */
    placeholder?: string;
  }>(),
  {
    streaming: false,
    disabled: false,
    placeholder: 'Напишите по-английски — репетитор ответит и разберёт ошибки',
  },
);

const emit = defineEmits<{ submit: []; stop: [] }>();

const length = computed(() => model.value.trim().length);
const canSend = computed(
  () => length.value > 0 && length.value <= MESSAGE_MAX && !props.streaming && !props.disabled,
);

async function focusComposer(): Promise<void> {
  await nextTick();
  const element = document.getElementById('chat-composer') as HTMLTextAreaElement | null;
  element?.focus();
}

const {
  state: speechState,
  seconds: speechSeconds,
  error: speechError,
  supported: speechSupported,
  isBusy: speechBusy,
  toggle: toggleSpeech,
  retry: retrySpeech,
} = useSpeechRecorder({
  onText: (text) => {
    model.value = appendSpeechText(model.value, text);
    void focusComposer();
  },
});

function submit(): void {
  if (!canSend.value) return;
  emit('submit');
}
</script>

<template>
  <div class="surface-fill rounded-xl border border-default p-2 shadow-sm">
    <label for="chat-composer" class="sr-only">Сообщение репетитору</label>

    <UTextarea
      id="chat-composer"
      v-model="model"
      :rows="2"
      :maxrows="8"
      :maxlength="MESSAGE_MAX"
      autoresize
      size="lg"
      :disabled="disabled"
      :placeholder="placeholder"
      class="w-full"
      :ui="{ base: 'resize-none border-0 shadow-none focus-visible:ring-0' }"
      @keydown.enter.exact.prevent="submit"
    />

    <UAlert
      v-if="speechError"
      class="mt-1.5"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      :description="speechError"
      role="alert"
    >
      <template #actions>
        <UButton
          color="neutral"
          variant="outline"
          size="md"
          class="max-lg:min-h-9"
          icon="i-lucide-rotate-ccw"
          @click="retrySpeech"
        >
          {{ SPEECH_ERROR_TEXTS.retry }}
        </UButton>
      </template>
    </UAlert>

    <div class="mt-1.5 flex items-center justify-between gap-2">
      <p v-if="!speechSupported" class="min-w-0 text-sm text-muted">
        {{ SPEECH_ERROR_TEXTS.unsupported }}
      </p>
      <p v-else class="hidden text-sm text-muted sm:block">
        Enter — отправить · Shift+Enter — новая строка
      </p>
      <p v-if="length > MESSAGE_MAX" class="text-sm text-error" role="alert">
        Слишком длинное сообщение
      </p>

      <div class="ml-auto flex shrink-0 items-center gap-2">
        <ChatVoiceButton
          :state="speechState"
          :seconds="speechSeconds"
          :supported="speechSupported"
          :disabled="disabled || speechBusy"
          @toggle="toggleSpeech"
        />

        <UButton
          v-if="streaming"
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-square"
          @click="emit('stop')"
        >
          Стоп
        </UButton>
        <UButton
          v-else
          size="lg"
          icon="i-lucide-send"
          :disabled="!canSend"
          @click="submit"
        >
          Отправить
        </UButton>
      </div>
    </div>
  </div>
</template>
