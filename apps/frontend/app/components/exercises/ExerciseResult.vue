<script setup lang="ts">
/**
 * Разбор одного задания упражнения: «Верно» / «Неверно» и эталон.
 *
 * Показывается только **после** проверки: эталон приходит в ответе
 * `POST /api/exercises/attempt`, до неё правильного ответа на экране нет (иначе
 * упражнение превращается в переписывание).
 *
 * Ошибка — не «двойка»: слово и иконка нейтральные (`success` только у верного
 * ответа), рядом — правильный вариант и то, что ответил владелец. Длинные
 * предложения и слова переносятся (`break-words`), горизонтального скролла нет.
 */
withDefaults(
  defineProps<{
    /** Засчитал ли сервер ответ. */
    correct: boolean;
    /** Эталон — форма из задания (для `order` — предложение целиком). */
    expected: string;
    /** Что ответил владелец (пусто — «пропустил»). */
    yourAnswer?: string;
  }>(),
  { yourAnswer: '' },
);
</script>

<template>
  <div class="surface-row space-y-1 p-3" role="status">
    <p
      class="flex items-center gap-2 text-base font-medium"
      :class="correct ? 'text-success' : 'text-highlighted'"
    >
      <UIcon
        :name="correct ? 'i-lucide-circle-check' : 'i-lucide-circle-dot'"
        class="size-5 shrink-0"
        aria-hidden="true"
      />
      {{ correct ? 'Верно' : 'Неверно' }}
    </p>

    <p v-if="!correct" class="break-words text-sm text-muted">
      Правильный ответ: <span class="font-medium text-highlighted">{{ expected }}</span>
    </p>

    <p v-if="!correct" class="break-words text-sm text-muted">
      Ваш ответ: <span class="text-highlighted">{{ yourAnswer || '—' }}</span>
    </p>
    <p v-else-if="yourAnswer" class="break-words text-sm text-muted">
      Ваш ответ: <span class="text-highlighted">{{ yourAnswer }}</span>
    </p>
  </div>
</template>
