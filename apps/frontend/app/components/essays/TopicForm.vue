<script setup lang="ts">
import { ESSAY_TOPIC_MAX } from '~/utils/essays';

/**
 * Форма «Новое сочинение» — только вид и поля.
 *
 * Диалог (`EssaysTopicDialog`) владеет данными: он зовёт модель за темой,
 * создаёт черновик и уводит на экран сочинения. Здесь — поле темы, кнопка
 * «Тема от репетитора», подсказка и объём задания, которые вернула модель, и
 * ошибки. Так форма годится и для шита на телефоне, и для модалки на десктопе,
 * и для витрины `/design` (презентационная, как `DictionaryLexemeForm`).
 *
 * Поле темы видно сразу и всегда доступно: без модели (`503`) сочинение пишется
 * с ручной темой, а не блокируется.
 */
const topic = defineModel<string>('topic', { default: '' });

const props = withDefaults(
  defineProps<{
    /** Подсказка репетитора к теме (что покрыть); `''` — её нет. */
    hint?: string;
    /** Сколько слов просил репетитор; `null` — тема ручная. */
    targetWords?: number | null;
    /** Идёт запрос темы к модели. */
    suggesting?: boolean;
    /** Русский текст ошибки темы (модель недоступна и т.п.). */
    suggestError?: string | null;
    /** Идёт создание черновика. */
    creating?: boolean;
    /** Ошибка создания черновика. */
    createError?: string | null;
    /** Текст ошибки поля темы (превышение длины). */
    topicError?: string | undefined;
    /** Можно создавать черновик (тема не пустая, запросы не идут). */
    canCreate?: boolean;
  }>(),
  {
    hint: '',
    targetWords: null,
    suggesting: false,
    suggestError: null,
    creating: false,
    createError: null,
    topicError: undefined,
    canCreate: false,
  },
);

const emit = defineEmits<{
  suggest: [];
  topicInput: [];
  create: [];
  cancel: [];
}>();

const busy = computed(() => props.suggesting || props.creating);

/** Enter в поле темы = «Начать сочинение» (форма, а не отдельный обработчик). */
function submit(): void {
  if (!props.canCreate) return;
  emit('create');
}
</script>

<template>
  <form class="space-y-4" novalidate @submit.prevent="submit">
    <!--
      Тема от репетитора — первое действие: владелец чаще не знает, о чём писать.
      Кнопка не занимает всю ширину (на 1440 это выглядело бы главным действием),
      но на телефоне растягивается: палец должен попадать без прицела.
    -->
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-sparkles"
        :loading="suggesting"
        :disabled="creating"
        @click="emit('suggest')"
      >
        Тема от репетитора
      </UButton>
      <p class="text-sm text-muted sm:text-right">
        {{ suggesting ? 'Репетитор думает над темой…' : 'По вашему уровню и слабым местам' }}
      </p>
    </div>

    <UAlert
      v-if="suggestError"
      color="warning"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Тема от репетитора не пришла"
      :description="suggestError"
      role="alert"
    />

    <UFormField
      label="Тема сочинения"
      name="essay-topic"
      required
      :description="`До ${ESSAY_TOPIC_MAX} символов — можно вписать свою`"
      :error="topicError"
    >
      <UInput
        v-model="topic"
        size="lg"
        class="w-full"
        placeholder="Например: стоит ли учиться за границей"
        autocomplete="off"
        :maxlength="ESSAY_TOPIC_MAX"
        :disabled="creating"
        @update:model-value="emit('topicInput')"
      />
    </UFormField>

    <!-- Задание репетитора: что покрыть и сколько слов — контекст, не обязательство -->
    <div v-if="hint || targetWords" class="surface-row space-y-1 p-3">
      <p class="text-xs uppercase tracking-wider text-muted">Задание репетитора</p>
      <p v-if="hint" class="text-sm break-words text-highlighted">{{ hint }}</p>
      <p v-if="targetWords" class="text-sm text-muted">
        Ориентир по объёму: {{ targetWords }} слов
      </p>
    </div>

    <UAlert
      v-if="createError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Черновик не создался"
      :description="createError"
      role="alert"
    />

    <div class="flex flex-wrap items-center justify-end gap-2">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        label="Отмена"
        :disabled="creating"
        @click="emit('cancel')"
      />
      <UButton
        type="submit"
        size="lg"
        icon="i-lucide-pencil-line"
        :loading="creating"
        :disabled="!canCreate"
      >
        Начать сочинение
      </UButton>
    </div>
  </form>
</template>
