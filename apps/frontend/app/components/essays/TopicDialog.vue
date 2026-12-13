<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import {
  ESSAY_TOPIC_MAX,
  essayTopicErrorText,
  type EssayDetail,
  type EssayTopicSource,
  type EssayTopicSuggestion,
} from '~/utils/essays';

/**
 * «Новое сочинение»: тема от репетитора или своя + объём.
 *
 * Почему диалог, а не экран: у сочинения нет ничего, кроме темы, — заводить
 * страницу-заготовку незачем. Диалог спрашивает тему, создаёт черновик
 * (`POST /api/essays`) и уводит на `/essays/:id`, где уже живёт текст.
 *
 * Деградация без LLM (`DESIGN.md` §5, `docs/areas/llm.md`):
 *  - `POST /api/essays/topic` может ответить `503`/`429` — это **не** тупик:
 *    диалог показывает русское объяснение, поле темы остаётся доступным, и
 *    сочинение пишется с ручной темой (модель нужна только для задания);
 *  - поэтому кнопка «Тема от репетитора» — не единственный вход: поле темы
 *    видно сразу, а не появляется «если модель упала».
 *
 * Источник темы (`topicSource`) запоминается на сервере: по нему видно, что
 * задание дал репетитор (у такого сочинения есть подсказка и объём).
 */
const open = defineModel<boolean>('open', { default: false });

const emit = defineEmits<{
  /** Черновик создан — страница уводит на `/essays/:id`. */
  created: [id: number];
}>();

const api = useApi();

/** Тема — единственное обязательное поле. */
const topic = ref('');
const hint = ref('');
const targetWords = ref<number | null>(null);
const topicSource = ref<EssayTopicSource>('manual');

/** Идёт запрос темы к модели. */
const suggesting = ref(false);
/** Ошибка темы (модель недоступна) — не мешает писать свою. */
const suggestError = ref<string | null>(null);

/** Идёт создание черновика. */
const creating = ref(false);
const createError = ref<string | null>(null);

const trimmedTopic = computed(() => topic.value.trim());
const canCreate = computed(
  () => trimmedTopic.value.length > 0 && !creating.value && !suggesting.value,
);

/** Тема длиннее предела — видно до запроса, а не после `400`. */
const topicError = computed(() =>
  trimmedTopic.value.length > ESSAY_TOPIC_MAX
    ? `Тема — до ${ESSAY_TOPIC_MAX} символов`
    : undefined,
);

/* ───────────────────────── тема от репетитора ───────────────────────── */

async function suggest(): Promise<void> {
  if (suggesting.value) return;

  suggesting.value = true;
  suggestError.value = null;

  try {
    const suggestion = await api.request<EssayTopicSuggestion>('/essays/topic', {
      method: 'POST',
    });
    topic.value = suggestion.topic;
    hint.value = suggestion.hint ?? '';
    targetWords.value = suggestion.targetWords ?? null;
    topicSource.value = 'llm';
  } catch (e: any) {
    // Модель недоступна — тема остаётся за владельцем, поле не блокируем.
    suggestError.value = essayTopicErrorText(e?.data?.code, e?.data?.message);
    if (topicSource.value === 'llm') topicSource.value = 'manual';
  } finally {
    suggesting.value = false;
  }
}

/** Правка темы руками: подсказка модели к ней уже не относится к источнику. */
function onTopicInput(): void {
  if (topicSource.value === 'llm') topicSource.value = 'manual';
}

/* ───────────────────────── создание черновика ───────────────────────── */

async function create(): Promise<void> {
  if (!canCreate.value) return;

  creating.value = true;
  createError.value = null;

  try {
    const body: {
      topic: string;
      topicSource: EssayTopicSource;
      hint?: string;
      targetWords?: number;
    } = { topic: trimmedTopic.value, topicSource: topicSource.value };
    if (hint.value.trim()) body.hint = hint.value.trim();
    if (targetWords.value) body.targetWords = targetWords.value;

    const essay = await api.request<EssayDetail>('/essays', { method: 'POST', body });
    emit('created', essay.id);
  } catch (e: any) {
    createError.value =
      e?.data?.message || 'Черновик не создался — проверьте соединение и попробуйте ещё раз.';
  } finally {
    creating.value = false;
  }
}

/* ───────────────────────── состояние при открытии ───────────────────────── */

/**
 * Каждое открытие — чистое поле.
 *
 * Черновик диалога намеренно не запоминается: тема от репетитора каждый раз
 * новая (модель не должна повторяться), а «случайно оставшаяся» тема прошлого
 * раза выглядела бы как предложение репетитора.
 */
watch(open, (value) => {
  if (!value) return;
  topic.value = '';
  hint.value = '';
  targetWords.value = null;
  topicSource.value = 'manual';
  suggestError.value = null;
  createError.value = null;
});

/* ───────────────────────── телефон / десктоп ───────────────────────── */

const isPhone = ref(false);
let phoneQuery: MediaQueryList | null = null;
const onPhoneChange = (event: MediaQueryListEvent) => {
  isPhone.value = event.matches;
};

onMounted(() => {
  phoneQuery = window.matchMedia('(max-width: 1023px)');
  isPhone.value = phoneQuery.matches;
  phoneQuery.addEventListener('change', onPhoneChange);
});

onUnmounted(() => {
  phoneQuery?.removeEventListener('change', onPhoneChange);
});

/** Фокус внутрь диалога: `UDrawer` отменяет автофокус reka-ui (см. `LexemeForm`). */
const bodyEl = ref<HTMLElement | null>(null);

watch(open, async (value) => {
  if (!value || !import.meta.client) return;
  await nextTick();
  requestAnimationFrame(() => bodyEl.value?.focus({ preventScroll: true }));
});

const title = 'Новое сочинение';
const description = 'Тема и объём. Тему может предложить репетитор — по вашему уровню и слабым местам.';
</script>

<template>
  <ClientOnly>
    <UDrawer
      v-if="isPhone"
      v-model:open="open"
      :title="title"
      :description="description"
      :close="{ size: 'lg' }"
      :dismissible="!creating"
    >
      <template #body>
        <div ref="bodyEl" tabindex="-1" class="focus:outline-none">
          <EssaysTopicForm
            v-model:topic="topic"
            :hint="hint"
            :target-words="targetWords"
            :suggesting="suggesting"
            :suggest-error="suggestError"
            :creating="creating"
            :create-error="createError"
            :topic-error="topicError"
            :can-create="canCreate"
            @suggest="suggest"
            @topic-input="onTopicInput"
            @create="create"
            @cancel="open = false"
          />
        </div>
      </template>
    </UDrawer>

    <UModal
      v-else
      v-model:open="open"
      :title="title"
      :description="description"
      :close="{ size: 'lg' }"
      :dismissible="!creating"
    >
      <template #body>
        <div ref="bodyEl" tabindex="-1" class="focus:outline-none">
          <EssaysTopicForm
            v-model:topic="topic"
            :hint="hint"
            :target-words="targetWords"
            :suggesting="suggesting"
            :suggest-error="suggestError"
            :creating="creating"
            :create-error="createError"
            :topic-error="topicError"
            :can-create="canCreate"
            @suggest="suggest"
            @topic-input="onTopicInput"
            @create="create"
            @cancel="open = false"
          />
        </div>
      </template>
    </UModal>
  </ClientOnly>
</template>
