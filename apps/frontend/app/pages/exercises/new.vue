<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import {
  TEXTBOOK_TEXT_MAX,
  textbookParseErrorText,
  textbookSaveErrorText,
  type TextbookDraft,
  type TextbookExerciseManaged,
} from '~/utils/textbook';

/**
 * /exercises/new — добавление учебникового упражнения (Мёрфи, D32, шаг 10.2b).
 *
 * Два шага на одном экране, без диалога:
 *  1. **«Вставьте текст упражнения из учебника»** → «Разобрать»
 *     (`POST /api/textbook-exercises/parse`). Черновик **не сохраняется**:
 *     сервер отдаёт, как модель разбила текст на пункты, пропуски и эталоны.
 *  2. **Предпросмотр черновика** (`TextbookDraftPreview`): название, источник и
 *     задание правятся, банк слов и пункты с эталонами проверяются глазами →
 *     «Сохранить упражнение» (`POST /api/textbook-exercises`) → переход на
 *     `/exercises/:id`.
 *
 * Почему отдельная страница, а не диалог: предпросмотр — это список из
 * нескольких десятков пунктов с пропусками, в модалку он не помещается, а
 * ссылка на новый экран работает и с клавиатуры, и с телефона.
 *
 * Ошибки:
 *  - модель не ответила / упёрлась в лимит / вернула мусор — русский текст и
 *    «Повторить»; **текст в поле не теряется** (он живёт в `text`, а не в
 *    ответе сервера);
 *  - отказ `400` при сохранении показывается текстом сервера: в нём названия
 *    полей и цифры («Пункт 2: пропусков не может быть больше 6»).
 */
definePageMeta({ middleware: ['auth', 'shell'] });

const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Новое упражнение · Упражнения · ${brandTitle.value}`) });

const api = useApi();
const router = useRouter();

/** Текст упражнения из учебника. Не сбрасывается ни при ошибке модели, ни после разбора. */
const text = ref('');

/** Идёт разбор текста моделью (`POST /parse`). */
const parsing = ref(false);
/** Ошибка разбора: русский текст с кодом отказа модели. */
const parseError = ref<string | null>(null);

/** Черновик от модели; `null` — текст ещё не разбирали. */
const draft = ref<TextbookDraft | null>(null);

/** Редактируемые поля черновика (строки: пустое поле значит «не задано»). */
const title = ref('');
const source = ref('');
const instruction = ref('');

/** Идёт сохранение (`POST /`). */
const saving = ref(false);
/** Ошибка сохранения — текстом сервера. */
const saveError = ref<string | null>(null);

const trimmedText = computed(() => text.value.trim());

/** «Разобрать» активна, только когда есть текст в пределах лимита API. */
const canParse = computed(
  () =>
    trimmedText.value.length > 0 &&
    trimmedText.value.length <= TEXTBOOK_TEXT_MAX &&
    !parsing.value,
);

/** «Сохранить» активна, когда есть черновик с пунктами и непустое название. */
const canSave = computed(
  () =>
    Boolean(draft.value) &&
    (draft.value?.items.length ?? 0) > 0 &&
    title.value.trim().length > 0 &&
    !saving.value,
);

/** Счётчик символов под полем: предел знает и сервер (`TEXTBOOK_TEXT_MAX`). */
const textHint = computed(() => `${text.value.length} из ${TEXTBOOK_TEXT_MAX} символов`);

/* ───────────────────────── разбор текста ───────────────────────── */

async function parse(): Promise<void> {
  if (!canParse.value) return;

  parsing.value = true;
  parseError.value = null;

  try {
    const result = await api.request<TextbookDraft>('/textbook-exercises/parse', {
      method: 'POST',
      body: { text: trimmedText.value },
    });
    draft.value = result;
    title.value = result.title ?? '';
    source.value = result.source ?? '';
    instruction.value = result.instruction ?? '';
    saveError.value = null;
  } catch (e: any) {
    // Текст остаётся в поле: ошибка модели — не повод вставлять его заново.
    parseError.value = textbookParseErrorText(e?.data?.code, e?.data?.message);
  } finally {
    parsing.value = false;
  }
}

/* ───────────────────────── сохранение ───────────────────────── */

async function save(): Promise<void> {
  const current = draft.value;
  if (!current || !canSave.value) return;

  saving.value = true;
  saveError.value = null;

  try {
    const created = await api.request<TextbookExerciseManaged>('/textbook-exercises', {
      method: 'POST',
      body: {
        title: title.value.trim(),
        source: source.value.trim() || null,
        instruction: instruction.value.trim() || null,
        // Непустой банк → вид `bank`; пусто/`null` → ввод с клавиатуры (`typing`).
        bank: current.bank && current.bank.length > 0 ? current.bank : null,
        items: current.items.map((item) => ({
          segments: item.segments,
          answers: item.answers,
          ...(item.alternatives ? { alternatives: item.alternatives } : {}),
        })),
      },
    });
    await router.push(`/exercises/${created.id}`);
  } catch (e: any) {
    saveError.value = textbookSaveErrorText(e?.data?.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Шапка вложенного экрана: назад к списку и видимый h1 (имя экрана) -->
    <header class="space-y-2">
      <div class="flex items-start gap-2">
        <UButton
          to="/exercises"
          color="neutral"
          variant="ghost"
          size="lg"
          icon="i-lucide-arrow-left"
          aria-label="К списку упражнений"
        />

        <div class="min-w-0 flex-1">
          <h1 class="text-lg font-semibold tracking-tight text-highlighted sm:text-xl">
            Новое упражнение
          </h1>
        </div>
      </div>
    </header>

    <!-- Шаг 1: текст из учебника → разбор моделью -->
    <UCard>
      <div class="space-y-3">
        <UFormField
          label="Текст упражнения"
          name="textbook-text"
          description="Вставьте упражнение из учебника как есть — с номерами, заданием и пропусками. Модель найдёт пропуски и эталоны; без нажатия «Разобрать» текст никуда не уходит."
        >
          <UTextarea
            v-model="text"
            :rows="10"
            :maxrows="24"
            autoresize
            size="lg"
            class="w-full"
            :maxlength="TEXTBOOK_TEXT_MAX"
            placeholder="Вставьте текст упражнения из учебника"
          />
        </UFormField>

        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted">
          <p>{{ textHint }}</p>
          <p v-if="!trimmedText">Пока пусто — вставьте текст упражнения</p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <UButton
            size="lg"
            icon="i-lucide-wand-sparkles"
            :loading="parsing"
            :disabled="!canParse"
            @click="parse"
          >
            Разобрать
          </UButton>
          <span class="text-sm text-muted">
            Разбор ничего не сохраняет — сначала покажем черновик.
          </span>
        </div>

        <UAlert
          v-if="parseError"
          color="error"
          variant="outline"
          icon="i-lucide-circle-alert"
          title="Текст не разобрался"
          :description="parseError"
          role="alert"
          :actions="[
            { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => parse() },
          ]"
        />
      </div>
    </UCard>

    <!-- Шаг 2: предпросмотр черновика и сохранение -->
    <UCard v-if="draft">
      <TextbookDraftPreview
        v-model:title="title"
        v-model:source="source"
        v-model:instruction="instruction"
        :items="draft.items"
        :bank="draft.bank"
        :saving="saving"
        :save-error="saveError"
        :can-save="canSave"
        @save="save"
      />
    </UCard>
  </div>
</template>
