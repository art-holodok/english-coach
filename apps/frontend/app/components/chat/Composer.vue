<script setup lang="ts">
import { MESSAGE_MAX } from '~/utils/chat';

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

    <div class="mt-1.5 flex items-center justify-between gap-2">
      <p class="hidden text-xs text-muted sm:block">
        Enter — отправить · Shift+Enter — новая строка
      </p>
      <p v-if="length > MESSAGE_MAX" class="text-xs text-error" role="alert">
        Слишком длинное сообщение
      </p>

      <div class="ml-auto flex shrink-0 items-center gap-2">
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
