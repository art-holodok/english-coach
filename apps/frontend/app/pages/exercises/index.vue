<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import {
  TEXTBOOK_LIST_LIMIT,
  emptyTextbookList,
  type TextbookList,
  type TextbookSummary,
} from '~/utils/textbook';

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
    <!-- Кнопка действия — строкой над контентом, справа; в пустом состоянии её
         заменяет CTA карточки, чтобы на экране была одна кнопка «Добавить». -->
    <header v-if="items.length > 0" class="flex flex-wrap items-center justify-end gap-3">
      <UButton size="lg" icon="i-lucide-plus" to="/exercises/new">Добавить упражнение</UButton>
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
  </div>
</template>
