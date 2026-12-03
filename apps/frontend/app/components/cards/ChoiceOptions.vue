<script setup lang="ts">
/**
 * Четыре варианта перевода (режим «с выбором ответа»).
 *
 * Варианты и правильный ответ приходят с сервера (`GET /api/cards/queue`):
 * клиент не собирает дистракторы сам и не знает заранее, где правильный.
 * После выбора кнопки блокируются и раскрашиваются ролями: верный — `success`,
 * выбранный неверный — `error`. Это подсказка, а не акцент экрана, поэтому
 * `primary` здесь не используется.
 *
 * Клавиши `1–4` обрабатывает страница; номера подписаны на кнопках.
 *
 * `aria-label` не задаётся: доступное имя — видимый текст кнопки (номер `UKbd`
 * и сам перевод), который идёт в том же порядке, что и на экране. Ручная
 * подпись «Вариант 1: …» не содержала видимый текст в его порядке — axe
 * `label-content-name-mismatch` (WCAG 2.5.3). Номер клавиши доступен через
 * `aria-keyshortcuts`.
 */
const props = withDefaults(
  defineProps<{
    /** Четыре варианта (перемешаны на сервере). */
    choices: string[];
    /** Что выбрал владелец; `null` — ещё не отвечал. */
    chosen: string | null;
    /** Правильный вариант. */
    correct: string;
    /** Блокировать кнопки (идёт запрос или показан разбор). */
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const emit = defineEmits<{ select: [choice: string] }>();

const answered = computed(() => props.chosen !== null);

/** Состояние кнопки: ещё не ответили / правильный / выбранный неверный. */
function variantFor(choice: string): 'outline' | 'soft' {
  if (!answered.value) return 'outline';
  return choice === props.correct || choice === props.chosen ? 'soft' : 'outline';
}

function colorFor(choice: string): 'success' | 'error' | 'neutral' {
  if (!answered.value) return 'neutral';
  if (choice === props.correct) return 'success';
  if (choice === props.chosen) return 'error';
  return 'neutral';
}

function iconFor(choice: string): string | undefined {
  if (!answered.value) return undefined;
  if (choice === props.correct) return 'i-lucide-check';
  if (choice === props.chosen) return 'i-lucide-x';
  return undefined;
}
</script>

<template>
  <div class="grid gap-2" role="group" aria-label="Варианты перевода">
    <UButton
      v-for="(choice, index) in choices"
      :key="choice"
      :color="colorFor(choice)"
      :variant="variantFor(choice)"
      size="lg"
      block
      :disabled="disabled || answered"
      :aria-keyshortcuts="String(index + 1)"
      class="min-h-12 justify-start text-left"
      @click="emit('select', choice)"
    >
      <span class="flex w-full items-center gap-2">
        <UKbd size="sm">{{ index + 1 }}</UKbd>
        <span class="min-w-0 flex-1 break-words">{{ choice }}</span>
        <UIcon v-if="iconFor(choice)" :name="iconFor(choice)!" class="size-4 shrink-0" />
      </span>
    </UButton>
  </div>
</template>
