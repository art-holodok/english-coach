<script setup lang="ts">
/**
 * Варианты ответа примитивов `choice` и `mask` (когда задание даёт `options`).
 *
 * Варианты и правильный ответ приходят с сервера: клиент не собирает
 * дистракторы сам и заранее не знает, где верный. Выбор до проверки — только
 * выделение выбранного (акцентная рамка + галочка + `aria-pressed`), без оценки:
 * вердикт «Верно»/«Неверно» появляется в разборе после ответа на весь набор.
 *
 * Почему `outline`, а не `soft`: кнопки лежат внутри карточки-панели, а мягкая
 * подложка акцента на панели не добирает контраст в тёмной теме (`DESIGN.md` §8:
 * `soft`/`subtle` — на холсте, в панелях — `outline`).
 *
 * Клавиши `1..4` обрабатывает страница; номера подписаны на кнопках.
 * `aria-label` не задаётся: доступное имя — видимый текст кнопки (номер `UKbd`
 * и сам вариант) в том же порядке, что на экране (`label-content-name-mismatch`,
 * WCAG 2.5.3). Номер клавиши доступен через `aria-keyshortcuts`.
 *
 * `type="button"` обязателен: рендерер живёт внутри `<form>` страницы, а
 * `UButton` без `type` — это `submit`.
 */
const props = withDefaults(
  defineProps<{
    /** Варианты (перемешаны на сервере). */
    options: string[];
    /** Выбранный вариант; пустая строка — ещё ничего не выбрано. */
    modelValue: string;
    /** Блокировать кнопки (идёт отправка попытки). */
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const selected = computed(() => props.modelValue.trim());

function pick(option: string): void {
  if (props.disabled) return;
  emit('update:modelValue', option);
}
</script>

<template>
  <div class="grid gap-2" role="group" aria-label="Варианты ответа">
    <UButton
      v-for="(option, index) in options"
      :key="`${index}-${option}`"
      type="button"
      :color="option === selected ? 'primary' : 'neutral'"
      variant="outline"
      size="lg"
      block
      :disabled="disabled"
      :aria-pressed="option === selected"
      :aria-keyshortcuts="index < 4 ? String(index + 1) : undefined"
      class="min-h-12 justify-start text-left"
      @click="pick(option)"
    >
      <span class="flex w-full items-center gap-2">
        <UKbd v-if="index < 4" size="sm">{{ index + 1 }}</UKbd>
        <span class="min-w-0 flex-1 break-words">{{ option }}</span>
        <UIcon
          v-if="option === selected"
          name="i-lucide-check"
          class="size-4 shrink-0"
          aria-hidden="true"
        />
      </span>
    </UButton>
  </div>
</template>
