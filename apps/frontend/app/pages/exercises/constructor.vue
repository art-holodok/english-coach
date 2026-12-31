<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import {
  SCENARIO_DESCRIPTION_MAX,
  SCENARIO_MATERIAL_MAX,
  SCENARIO_TITLE_MAX,
  scenarioProposeErrorText,
  scenarioSaveErrorText,
  type ScenarioDraft,
  type ScenarioManaged,
} from '~/utils/scenario';
import type { TextbookExerciseView, TextbookList } from '~/utils/textbook';

/**
 * /exercises/constructor — конструктор сценария упражнения (D32, этап 10.3).
 *
 * Владелец описывает методику словами и даёт материал (предложения/текст),
 * опционально выбрав готовое учебниковое упражнение как источник предложений.
 * «Собрать» → `POST /api/scenario-exercises/propose` (черновик **не
 * сохраняется**) → предпросмотр с этапами, банком, чанками и эталонами
 * бледным → «Сохранить сценарий» (`POST /api/scenario-exercises`) →
 * `/exercises/scenario/:id`.
 *
 * Ошибка модели — русский текст и «Повторить»; описание и материал остаются в
 * полях (живут отдельно от ответа сервера).
 */
definePageMeta({ middleware: ['auth', 'shell'] });

const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Конструктор сценария · Упражнения · ${brandTitle.value}`) });

const api = useApi();
const router = useRouter();

/** Описание методики словами и материал — не сбрасываются при ошибках. */
const description = ref('');
const material = ref('');
const selectedTextbook = ref('none');
const loadingTextbook = ref(false);
const textbookLoadError = ref<string | null>(null);

/** Список учебниковых упражнений для источника предложений (необязательно). */
const { data: textbookList } = await useAsyncData<TextbookList>(
  'scenario-textbook-options',
  () => api.request<TextbookList>('/textbook-exercises'),
  { default: () => ({ items: [] }) },
);

const textbookItems = computed(() => [
  { label: 'Без учебникового упражнения', value: 'none' },
  ...(textbookList.value?.items ?? []).map((item) => ({
    label: item.title || 'Упражнение без названия',
    value: String(item.id),
  })),
]);

/** Подставить предложения выбранного упражнения в материал (с пропусками `___`). */
async function onTextbookChange(value: string | number): Promise<void> {
  const choice = String(value ?? 'none');
  selectedTextbook.value = choice;
  textbookLoadError.value = null;
  if (choice === 'none') return;

  loadingTextbook.value = true;
  try {
    const view = await api.request<TextbookExerciseView>(`/textbook-exercises/${choice}`);
    const text = (view.items ?? [])
      .map((item) => (item.segments ?? []).join(' ___ '))
      .filter((line) => line.trim().length > 0)
      .join('\n');
    if (text.trim()) material.value = text.slice(0, SCENARIO_MATERIAL_MAX);
  } catch (e: any) {
    textbookLoadError.value =
      e?.data?.message || 'Не удалось загрузить упражнение из библиотеки — попробуйте ещё раз.';
  } finally {
    loadingTextbook.value = false;
  }
}

/* ───────────────────────── сборка моделью ───────────────────────── */

const proposing = ref(false);
const proposeError = ref<string | null>(null);
const draft = ref<ScenarioDraft | null>(null);

const title = ref('');
const draftDescription = ref('');

const saving = ref(false);
const saveError = ref<string | null>(null);

const trimmedDescription = computed(() => description.value.trim());
const trimmedMaterial = computed(() => material.value.trim());

const canPropose = computed(
  () =>
    trimmedDescription.value.length > 0 &&
    trimmedMaterial.value.length > 0 &&
    trimmedDescription.value.length <= SCENARIO_DESCRIPTION_MAX &&
    trimmedMaterial.value.length <= SCENARIO_MATERIAL_MAX &&
    !proposing.value,
);

const canSave = computed(
  () =>
    Boolean(draft.value) &&
    (draft.value?.items.length ?? 0) > 0 &&
    title.value.trim().length > 0 &&
    !saving.value,
);

const descriptionHint = computed(
  () => `${description.value.length} из ${SCENARIO_DESCRIPTION_MAX} символов`,
);
const materialHint = computed(() => `${material.value.length} из ${SCENARIO_MATERIAL_MAX} символов`);

async function propose(): Promise<void> {
  if (!canPropose.value) return;
  proposing.value = true;
  proposeError.value = null;

  try {
    const result = await api.request<ScenarioDraft>('/scenario-exercises/propose', {
      method: 'POST',
      body: {
        description: trimmedDescription.value,
        material: trimmedMaterial.value,
      },
    });
    draft.value = result;
    title.value = result.title ?? '';
    draftDescription.value = result.description ?? '';
    saveError.value = null;
  } catch (e: any) {
    proposeError.value = scenarioProposeErrorText(e?.data?.code, e?.data?.message);
  } finally {
    proposing.value = false;
  }
}

async function save(): Promise<void> {
  const current = draft.value;
  if (!current || !canSave.value) return;
  saving.value = true;
  saveError.value = null;

  try {
    const created = await api.request<ScenarioManaged>('/scenario-exercises', {
      method: 'POST',
      body: {
        title: title.value.trim().slice(0, SCENARIO_TITLE_MAX),
        description: draftDescription.value.trim(),
        stages: current.stages,
        items: current.items,
      },
    });
    await router.push(`/exercises/scenario/${created.id}`);
  } catch (e: any) {
    saveError.value = scenarioSaveErrorText(e?.data?.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="w-full space-y-4">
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
            Конструктор сценария
          </h1>
          <p class="mt-1 max-w-2xl text-sm text-muted">
            Опишите методику словами и дайте материал — модель соберёт три шага на одних
            предложениях: подстановка слов, выбор незнакомых чанков и их ввод по памяти.
          </p>
        </div>
      </div>
    </header>

    <!-- Шаг 1: описание, материал и источник предложений -->
    <UCard>
      <div class="space-y-4">
        <UFormField
          label="Опишите сценарий словами"
          name="scenario-description"
          required
          description="Например: «Основное упражнение с выбором слов, затем выделить незнакомые чанки и вписать их по памяти»."
        >
          <UTextarea
            v-model="description"
            :rows="4"
            :maxrows="10"
            autoresize
            size="lg"
            class="w-full"
            :maxlength="SCENARIO_DESCRIPTION_MAX"
            placeholder="Опишите методику словами"
          />
        </UFormField>

        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted">
          <p>{{ descriptionHint }}</p>
          <p v-if="!trimmedDescription">Пока пусто — опишите сценарий словами</p>
        </div>

        <UFormField
          label="Источник предложений (необязательно)"
          name="scenario-textbook"
          description="Можно выбрать готовое упражнение из библиотеки — его предложения подставятся в материал, их можно поправить."
        >
          <USelect
            :model-value="selectedTextbook"
            :items="textbookItems"
            size="lg"
            class="w-full"
            :loading="loadingTextbook"
            :disabled="loadingTextbook"
            @update:model-value="onTextbookChange"
          />
        </UFormField>

        <UAlert
          v-if="textbookLoadError"
          color="error"
          variant="outline"
          icon="i-lucide-circle-alert"
          title="Упражнение не загрузилось"
          :description="textbookLoadError"
          role="alert"
        />

        <UFormField
          label="Материал"
          name="scenario-material"
          required
          description="Предложения или короткий текст, на котором модель соберёт сценарий. Пропуски учебникового упражнения обозначены ___."
        >
          <UTextarea
            v-model="material"
            :rows="10"
            :maxrows="24"
            autoresize
            size="lg"
            class="w-full"
            :maxlength="SCENARIO_MATERIAL_MAX"
            placeholder="Вставьте предложения или текст для упражнения"
          />
        </UFormField>

        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted">
          <p>{{ materialHint }}</p>
          <p v-if="!trimmedMaterial">Пока пусто — добавьте материал</p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <UButton
            size="lg"
            icon="i-lucide-wand-sparkles"
            :loading="proposing"
            :disabled="!canPropose"
            @click="propose"
          >
            Собрать
          </UButton>
          <span class="text-sm text-muted">Сборка ничего не сохраняет — сначала покажем черновик.</span>
        </div>

        <UAlert
          v-if="proposeError"
          color="error"
          variant="outline"
          icon="i-lucide-circle-alert"
          title="Сценарий не собрался"
          :description="proposeError"
          role="alert"
          :actions="[
            { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => propose() },
          ]"
        />
      </div>
    </UCard>

    <!-- Шаг 2: предпросмотр черновика и сохранение -->
    <UCard v-if="draft">
      <ScenarioDraftPreview
        v-model:title="title"
        v-model:description="draftDescription"
        :stages="draft.stages"
        :items="draft.items"
        :saving="saving"
        :save-error="saveError"
        :can-save="canSave"
        @save="save"
      />
    </UCard>
  </div>
</template>
