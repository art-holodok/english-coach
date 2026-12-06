<script setup lang="ts">
/**
 * «Дашборд» → «Слово дня»: одно слово из словаря с переводом и контекстом.
 *
 * Выбор слова — на сервере (`GET /api/lexemes/word-of-day`, детерминированно по
 * номеру локального дня), клиент только показывает. Это единственный способ
 * получить одинаковое слово в SSR и в браузере: `Math.random()` или «перемешать
 * на клиенте» дали бы hydration mismatch.
 *
 * Части речи в данных нет, поэтому бейдж — «фраза» (в тексте есть пробел) или
 * «слово»; «фразовый глагол» не выдумываем. Озвучки (TTS) пока нет — кнопка на
 * месте, но выключена и говорит об этом в подписи.
 *
 * Пустой словарь не убирает блок: вместо слова «—», вместо перевода «Словарь пока
 * пуст», действие — «Добавить слово» в `/dictionary`.
 */
import type { WordOfDay } from '~/utils/lexemes';
import { highlightWord, wordKind } from '~/utils/today';

const props = defineProps<{
  word: WordOfDay | null;
  /** Первая загрузка слова. */
  loading?: boolean;
}>();

/** Контекст, разбитый по первому вхождению слова (без `v-html`). */
const highlighted = computed(() =>
  props.word ? highlightWord(props.word.context, props.word.text) : null,
);

/** Метка части речи: «фраза» или «слово». */
const kind = computed(() => (props.word ? wordKind(props.word.text) : 'слово'));
</script>

<template>
  <!-- `shrink-0` — высоту диктует содержимое (цепочка высот главной,
       `today/Dashboard.vue`). В компактном режиме (`short`, ≤ 820px по высоте)
       отступы и интервалы плотнее — как в макете `/preview` (`DESIGN.md` §5). -->
  <div class="shrink-0 px-4 py-3 sm:px-5 short:py-2">
    <h2 class="text-sm font-medium text-highlighted">Слово дня</h2>

    <div v-if="loading" class="mt-1.5 space-y-2" aria-hidden="true">
      <USkeleton class="h-5 w-32" />
      <USkeleton class="h-3 w-40" />
      <USkeleton class="h-10 rounded-lg" />
    </div>

    <template v-else-if="word">
      <p class="mt-1.5 text-base font-medium text-highlighted short:mt-1">{{ word.text }}</p>
      <p class="text-xs text-muted">{{ word.translation ?? 'перевода пока нет' }}</p>

      <p
        v-if="word.context"
        class="surface-row mt-2 px-2.5 py-2 text-sm text-muted short:mt-1.5"
      >
        <template v-if="highlighted">{{ highlighted.before }}<span class="text-highlighted">{{ highlighted.match }}</span>{{ highlighted.after }}</template>
        <template v-else>{{ word.context }}</template>
      </p>

      <div class="mt-2 flex items-center justify-between gap-2 short:mt-1.5">
        <UBadge color="neutral" variant="subtle" size="sm">{{ kind }}</UBadge>

        <!-- Озвучки нет: кнопка выключена, подпись объясняет почему. На телефоне
             цель ≥ 36×36 (`DESIGN.md` §5): `size="md"` даёт 32px, до lg поднимаем до 36. -->
        <UButton
          class="max-lg:size-9"
          color="neutral"
          variant="ghost"
          size="md"
          icon="i-lucide-volume-2"
          disabled
          title="Озвучка появится позже"
          aria-label="Озвучка появится позже"
        />
      </div>
    </template>

    <template v-else>
      <p class="mt-1.5 text-base font-medium text-highlighted">—</p>
      <p class="text-xs text-muted">Словарь пока пуст</p>
      <UButton class="mt-2 max-lg:min-h-9" to="/dictionary" icon="i-lucide-plus" size="sm">
        Добавить слово
      </UButton>
    </template>
  </div>
</template>
