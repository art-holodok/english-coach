<script setup lang="ts">
/**
 * Карточка повторения: лицо (вопрос) и оборот (ответ + предложение-контекст).
 *
 * Презентационный компонент — состояние знает страница (`/cards`): она решает,
 * показан ли ответ, и передаёт готовые строки. Тот же вид используется на
 * витрине `/design`, поэтому здесь нет ни запросов, ни логики FSRS.
 *
 * Правила вида: высота лица фиксирована (карточка не «прыгает» при перевороте),
 * текст лица крупный, оборот — тот же крупный кегль (акцент `primary` на экране
 * один и принадлежит действию), контекст — вторичный и курсивом.
 * Только токены (`DESIGN.md` §2–4), свои цвета не задаются.
 *
 * `contextOnFront` — для продукции (D26): оборот там скрыт (владелец пишет
 * определение по памяти), а контекст-предложение остаётся подсказкой. По
 * умолчанию контекст появляется вместе с ответом, как раньше.
 */
const props = withDefaults(
  defineProps<{
    /** Текст лица: слово или перевод — зависит от направления карточки. */
    front: string;
    /** Текст оборота: ответ. */
    back: string;
    /** Предложение, в котором встретилось слово (показывается на обороте). */
    context?: string;
    /** Надпись над лицом («Слово» / «Перевод»). */
    frontLabel?: string;
    /** Надпись над оборотом. */
    backLabel?: string;
    /** Показан ли ответ. */
    revealed?: boolean;
    /**
     * Показывать контекст-предложение и при скрытом обороте.
     *
     * Продукция (D26): оборот скрыт, но контекст нужен — это подсказка, в каком
     * смысле слово встретилось. В остальных режимах контекст — часть ответа и
     * появляется вместе с ним, поэтому вид по умолчанию не меняется.
     */
    contextOnFront?: boolean;
    /** Направление карточки — только для подписи. */
    direction?: string;
  }>(),
  {
    context: '',
    frontLabel: 'Слово',
    backLabel: 'Перевод',
    revealed: false,
    contextOnFront: false,
    direction: '',
  },
);

const directionLabel = computed(() =>
  props.direction === 'tr_word' ? 'перевод → слово' : 'слово → перевод',
);
</script>

<template>
  <UCard
    :ui="{ body: 'p-5 sm:p-8' }"
    class="min-h-64"
    :aria-label="`Карточка: ${directionLabel}`"
  >
    <div class="flex flex-col items-center justify-center gap-4 text-center">
      <p class="text-xs uppercase tracking-wider text-muted">{{ frontLabel }}</p>
      <p class="text-2xl font-semibold tracking-tight text-highlighted break-words sm:text-4xl">
        {{ front }}
      </p>

      <!-- Контекст при скрытом обороте — только там, где его просят показать
           (продукция): в узнавании он часть ответа и живёт ниже, под чертой. -->
      <p
        v-if="context && contextOnFront && !revealed"
        class="max-w-prose text-sm italic text-muted"
      >
        «{{ context }}»
      </p>

      <template v-if="revealed">
        <div class="h-px w-16 bg-border" aria-hidden="true" />
        <p class="text-xs uppercase tracking-wider text-muted">{{ backLabel }}</p>
        <p class="text-xl font-medium text-highlighted break-words sm:text-2xl">{{ back }}</p>
        <p v-if="context" class="max-w-prose text-sm italic text-muted">
          «{{ context }}»
        </p>
      </template>
    </div>
  </UCard>
</template>
