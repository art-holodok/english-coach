<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import {
  TEXTBOOK_LIST_LIMIT,
  emptyTextbookList,
  type TextbookList,
  type TextbookSummary,
} from '~/utils/textbook';
import {
  SCENARIO_LIST_LIMIT,
  emptyScenarioList,
  type ScenarioList,
  type ScenarioSummary,
} from '~/utils/scenario';

/**
 * /exercises — библиотека учебниковых упражнений (Мёрфи, D32, этап 10.2, шаг 10.2b).
 *
 * Зачем раздел: владелец вставляет текст упражнения из учебника — модель
 * разбирает его на пункты с пропусками, упражнение сохраняется в библиотеку и
 * проходится интерактивно (вписать слово или перетащить из банка) с проверкой и
 * разбором на сервере. До этого здесь стояла заглушка (шаг 10.1), а дневной
 * набор на примитивах переехал четвёртым режимом в «Карточки».
 *
 * Данные — один `useAsyncData` (SSR): список, счётчики пунктов/пропусков и
 * статистику попыток считает сервер (`GET /api/textbook-exercises`), клиент
 * ничего не досчитывает. Карточка открывает `/exercises/:id`; добавление живёт
 * отдельной страницей `/exercises/new` (там же предпросмотр черновика) — в
 * диалог длинный разбор не помещается, а ссылка на новый экран работает и с
 * клавиатуры, и с телефона.
 *
 * Удаление — из карточки, с подтверждением в модальном диалоге (не браузерный
 * `confirm()`): уходят и упражнение, и его попытки (значит, и вклад в «План»).
 *
 * Заголовок раздела — в шапке оболочки (`utils/app-nav.ts`): в контенте остаётся
 * скрытый `h1` и `title` вкладки «Упражнения · <бренд>».
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/** Заголовок вкладки: «Раздел · бренд» — бренд из настроек, не хардкод. */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Упражнения · ${brandTitle.value}`) });

const api = useApi();
const toast = useToast();

const { data, status, refresh, error: fetchError } = await useAsyncData<TextbookList>(
  'textbook-exercises-list',
  () => api.request<TextbookList>('/textbook-exercises'),
  { default: emptyTextbookList },
);

const items = computed<TextbookSummary[]>(() => data.value?.items ?? []);

/** Сценарии конструктора (10.3): отдельный список в секции «Сценарии». */
const {
  data: scenariosData,
  status: scenariosStatus,
  refresh: refreshScenarios,
  error: scenariosFetchError,
} = await useAsyncData<ScenarioList>(
  'scenario-exercises-list',
  () => api.request<ScenarioList>('/scenario-exercises'),
  { default: emptyScenarioList },
);
const scenarioItems = computed<ScenarioSummary[]>(() => scenariosData.value?.items ?? []);
const scenarioLoaded = ref(scenariosStatus.value === 'success');
watch(scenariosStatus, (value) => {
  if (value === 'success') scenarioLoaded.value = true;
});
const scenarioLoadError = computed(() => {
  if (scenariosStatus.value !== 'error') return null;
  return (scenariosFetchError.value as any)?.data?.message || 'Не удалось загрузить сценарии';
});

/* ───────────────────────── удаление сценария ───────────────────────── */

const scenarioDeleteOpen = ref(false);
const pendingDeleteScenario = ref<ScenarioSummary | null>(null);
const deletingScenario = ref(false);
const scenarioDeleteError = ref<string | null>(null);

function askDeleteScenario(scenario: ScenarioSummary): void {
  pendingDeleteScenario.value = scenario;
  scenarioDeleteError.value = null;
  scenarioDeleteOpen.value = true;
}

async function confirmDeleteScenario(): Promise<void> {
  const scenario = pendingDeleteScenario.value;
  if (!scenario || deletingScenario.value) return;
  deletingScenario.value = true;
  scenarioDeleteError.value = null;

  try {
    await api.request(`/scenario-exercises/${scenario.id}`, { method: 'DELETE' });
    scenarioDeleteOpen.value = false;
    pendingDeleteScenario.value = null;
    toast.add({
      title: 'Сценарий удалён',
      description: `«${scenario.title || 'Без названия'}» больше нет в списке`,
      icon: 'i-lucide-trash-2',
      color: 'success',
    });
    await refreshScenarios();
  } catch (e: any) {
    scenarioDeleteError.value =
      e?.data?.message || 'Удалить не удалось — проверьте соединение и попробуйте ещё раз.';
  } finally {
    deletingScenario.value = false;
  }
}

/** Скелетон — только на первой загрузке: обновление списка не мигает. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить упражнения';
});

/* ───────────────────────── удаление ───────────────────────── */

const deleteOpen = ref(false);
const pendingDelete = ref<TextbookSummary | null>(null);
const deleting = ref(false);
const deleteError = ref<string | null>(null);

function askDelete(exercise: TextbookSummary): void {
  pendingDelete.value = exercise;
  deleteError.value = null;
  deleteOpen.value = true;
}

/**
 * `DELETE /api/textbook-exercises/:id` — уносит и упражнение, и его попытки
 * (физически). Поэтому подтверждение честно говорит про попытки и «План».
 */
async function confirmDelete(): Promise<void> {
  const exercise = pendingDelete.value;
  if (!exercise || deleting.value) return;

  deleting.value = true;
  deleteError.value = null;

  try {
    await api.request(`/textbook-exercises/${exercise.id}`, { method: 'DELETE' });
    deleteOpen.value = false;
    pendingDelete.value = null;
    toast.add({
      title: 'Упражнение удалено',
      description: `«${exercise.title || 'Без названия'}» больше нет в библиотеке`,
      icon: 'i-lucide-trash-2',
      color: 'success',
    });
    await refresh();
  } catch (e: any) {
    deleteError.value =
      e?.data?.message || 'Удалить не удалось — проверьте соединение и попробуйте ещё раз.';
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Кнопки действий — строкой над контентом, справа; «Добавить упражнение»
         в пустом состоянии заменяет CTA карточки, чтобы не дублировать кнопку. -->
    <header class="flex flex-wrap items-center justify-end gap-3">
      <UButton
        to="/exercises/constructor"
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-wand-sparkles"
      >
        Конструктор
      </UButton>
      <UButton v-if="items.length > 0" size="lg" icon="i-lucide-plus" to="/exercises/new">
        Добавить упражнение
      </UButton>
    </header>

    <!-- Название раздела живёт в шапке оболочки; в контенте — только скрытый h1 -->
    <h1 class="sr-only">Упражнения</h1>

    <!-- Загрузка: скелетоны той же формы, что и строки списка -->
    <div v-if="!loaded && !loadError" class="space-y-2" aria-hidden="true">
      <USkeleton v-for="i in 4" :key="i" class="h-20 rounded-[var(--radius-row)]" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Упражнения не загрузились"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
      ]"
    />

    <!-- Пусто: приглашение и действие -->
    <UCard v-else-if="items.length === 0" :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-pen-line" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">Пока нет упражнений</p>
      <p class="mx-auto mt-1 max-w-sm text-sm text-muted">
        Вставьте текст упражнения из учебника — приложение разберёт его на пункты с пропусками
        и эталонами, а вы пройдёте упражнение и увидите разбор.
      </p>
      <UButton to="/exercises/new" size="lg" class="mt-5" icon="i-lucide-plus">
        Добавить упражнение
      </UButton>
    </UCard>

    <template v-else>
      <ul class="space-y-2">
        <TextbookCard
          v-for="exercise in items"
          :key="exercise.id"
          :exercise="exercise"
          @delete="askDelete"
        />
      </ul>

      <p v-if="items.length >= TEXTBOOK_LIST_LIMIT" class="text-sm text-muted">
        Показаны последние {{ TEXTBOOK_LIST_LIMIT }} упражнений — самые свежие сверху.
      </p>
    </template>

    <!-- Сценарии конструктора (D32, этап 10.3): список, открытие, удаление -->
    <section class="space-y-2" aria-labelledby="scenario-list-title">
      <h2 id="scenario-list-title" class="text-base font-medium text-highlighted">Сценарии</h2>
      <p class="max-w-2xl text-sm text-muted">
        Сценарии из конструктора: три шага на ваших предложениях — подстановка слов, выбор
        незнакомых чанков и их ввод по памяти с проверкой моделью.
      </p>

      <div v-if="!scenarioLoaded && !scenarioLoadError" class="space-y-2" aria-hidden="true">
        <USkeleton v-for="i in 2" :key="`scenario-skeleton-${i}`" class="h-20 rounded-[var(--radius-row)]" />
      </div>

      <UAlert
        v-else-if="scenarioLoadError"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        title="Сценарии не загрузились"
        :description="scenarioLoadError"
        role="alert"
        :actions="[
          { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refreshScenarios() },
        ]"
      />

      <UCard v-else-if="scenarioItems.length === 0" :ui="{ body: 'p-8 text-center' }">
        <UIcon name="i-lucide-wand-sparkles" class="mx-auto size-8 text-muted" />
        <p class="mt-3 text-base font-medium text-highlighted">Пока нет сценариев</p>
        <p class="mx-auto mt-1 max-w-sm text-sm text-muted">
          Опишите методику словами — модель соберёт три шага на ваших предложениях,
          а вы проверите черновик и сохраните его.
        </p>
        <UButton
          to="/exercises/constructor"
          color="neutral"
          variant="outline"
          size="lg"
          class="mt-5"
          icon="i-lucide-wand-sparkles"
        >
          Создать сценарий
        </UButton>
      </UCard>

      <template v-else>
        <ul class="space-y-2">
          <ScenarioCard
            v-for="scenario in scenarioItems"
            :key="scenario.id"
            :scenario="scenario"
            @delete="askDeleteScenario"
          />
        </ul>
        <p v-if="scenarioItems.length >= SCENARIO_LIST_LIMIT" class="text-sm text-muted">
          Показаны последние {{ SCENARIO_LIST_LIMIT }} сценариев — самые свежие сверху.
        </p>
      </template>
    </section>

    <!-- Подтверждение удаления: модальный диалог, а не браузерный confirm() -->
    <UModal
      v-model:open="deleteOpen"
      title="Удалить упражнение?"
      :description="`«${pendingDelete?.title || 'Без названия'}» уйдёт из библиотеки вместе с попытками.`"
      :close="{ size: 'lg' }"
      @after:leave="pendingDelete = null"
    >
      <template #body>
        <div class="space-y-3">
          <p class="text-sm text-muted">
            Упражнение удаляется целиком: пройти его заново или посмотреть прошлые попытки
            будет нельзя. Его попытки перестанут учитываться в «Плане».
          </p>
          <UAlert
            v-if="deleteError"
            color="error"
            variant="soft"
            icon="i-lucide-circle-alert"
            title="Не удалилось"
            :description="deleteError"
            role="alert"
          />
        </div>
      </template>
      <template #footer>
        <div class="flex w-full items-center justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            size="lg"
            label="Отмена"
            :disabled="deleting"
            @click="deleteOpen = false"
          />
          <UButton
            color="error"
            icon="i-lucide-trash-2"
            size="lg"
            label="Удалить"
            :loading="deleting"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>

    <!-- Подтверждение удаления сценария -->
    <UModal
      v-model:open="scenarioDeleteOpen"
      title="Удалить сценарий?"
      :description="`«${pendingDeleteScenario?.title || 'Без названия'}» уйдёт из списка вместе с попытками.`"
      :close="{ size: 'lg' }"
      @after:leave="pendingDeleteScenario = null"
    >
      <template #body>
        <div class="space-y-3">
          <p class="text-sm text-muted">
            Сценарий удаляется целиком: пройти его заново или посмотреть прошлые попытки будет
            нельзя. Его попытки перестанут учитываться в «Плане».
          </p>
          <UAlert
            v-if="scenarioDeleteError"
            color="error"
            variant="soft"
            icon="i-lucide-circle-alert"
            title="Не удалилось"
            :description="scenarioDeleteError"
            role="alert"
          />
        </div>
      </template>
      <template #footer>
        <div class="flex w-full items-center justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            size="lg"
            label="Отмена"
            :disabled="deletingScenario"
            @click="scenarioDeleteOpen = false"
          />
          <UButton
            color="error"
            icon="i-lucide-trash-2"
            size="lg"
            label="Удалить"
            :loading="deletingScenario"
            @click="confirmDeleteScenario"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>
