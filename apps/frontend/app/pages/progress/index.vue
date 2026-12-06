<script setup lang="ts">
import { useBranding } from '~/composables/useBranding';
import { emptyProgressOverview, type ProgressOverview } from '~/utils/progress';

/**
 * /progress — экран «Прогресс» (D29).
 *
 * Что здесь есть: сводка по трём навыкам с изменением за месяц, строка недели
 * «артикли: 4,1 → 2,3 на 100 слов», счётчики за окно и список тем с частотой,
 * трендом и статусом. Первые две темы (те же, что в фокусе репетитора) выделены;
 * остальные — под «Показать все», чтобы экран не превращался в список претензий.
 *
 * Данные — один `useAsyncData` (SSR): витрину считает сервер из журнала ошибок,
 * клиент ничего не агрегирует и не сортирует по-своему. Раскрытая тема — только
 * UI-состояние, сами примеры грузит `ProgressTopicDetail` своим запросом.
 *
 * В рейл раздел не добавлен намеренно: вход — из виджета на «Дашборде» и из меню
 * профиля в шапке. Прогресс смотрят по запросу, а не каждый заход.
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Заголовок вкладки: «Раздел · бренд». Бренд не хардкодим — в проде он
 * настраивается (`BRAND_TITLE`) и приходит из `useBranding()`.
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Прогресс · ${brandTitle.value}`) });

const api = useApi();

const { data, status, refresh, error: fetchError } = await useAsyncData<ProgressOverview>(
  'progress-overview',
  () => api.request<ProgressOverview>('/progress'),
  { default: emptyProgressOverview },
);

const overview = computed(() => data.value ?? emptyProgressOverview());
const topics = computed(() => overview.value.topics);
const focusCodes = computed(() => new Set(overview.value.focus.map((topic) => topic.code)));

/** Скелетон — только на первой загрузке: обновление не мигает. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось посчитать прогресс';
});

/** Раскрытая тема (одна за раз — экран не разъезжается на десять блоков). */
const expanded = ref<string | null>(null);

/** Показать все темы, а не только первые две. */
const showAll = ref(false);

/** Видимые строки: в фокусе — всегда, остальные — по кнопке «Показать все». */
const visibleTopics = computed(() => {
  if (showAll.value) return topics.value;
  const focused = topics.value.filter((topic) => focusCodes.value.has(topic.code));
  return focused.length > 0 ? focused.slice(0, 2) : topics.value.slice(0, 2);
});
const hiddenCount = computed(() => Math.max(0, topics.value.length - visibleTopics.value.length));

/**
 * «Мало данных» — тем нет: показываем приглашение, а не пустой список.
 * Счётчики слов/лексем не признак «данных хватает»: без разобранных ошибок
 * темы не появятся, поэтому одно лишь `words > 0` пустое состояние не отменяет.
 */
const isEmpty = computed(() => topics.value.length === 0);

function toggleTopic(code: string): void {
  expanded.value = expanded.value === code ? null : code;
}
</script>

<template>
  <!-- Ритм DESIGN.md §4: описание → 16px (space-y-4) → контент. Название раздела
       живёт в шапке оболочки, в контенте остаётся только скрытый `h1`. -->
  <div class="w-full space-y-4">
    <!-- Один `h1` раздела, визуально скрытый; первый видимый текст — описание.
         Кнопка действия выровнена по описанию (items-start), а не по заголовку. -->
    <header>
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h1 class="sr-only">Прогресс</h1>
          <p class="max-w-xl text-sm text-muted">
            Что уже получается и что стоит подтянуть. Считается само по вашим занятиям,
            повторениям и сочинениям — отмечать ничего не нужно.
          </p>
        </div>

        <UButton to="/chat" color="neutral" variant="outline" size="lg" icon="i-lucide-message-circle">
          К занятиям
        </UButton>
      </div>
    </header>

    <!-- Загрузка: скелетоны той же формы, что и сводка с темами -->
    <div v-if="status === 'pending' && !loaded" class="space-y-3" aria-hidden="true">
      <div class="grid gap-3 sm:grid-cols-3">
        <USkeleton v-for="i in 3" :key="`skill-${i}`" class="h-32 rounded-xl" />
      </div>
      <USkeleton class="h-28 rounded-xl" />
      <USkeleton v-for="i in 2" :key="`topic-${i}`" class="h-20 rounded-xl" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Прогресс не открылся"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
      ]"
    />

    <!-- Пусто: приглашение, а не стопка нулей -->
    <UCard v-else-if="isEmpty" variant="subtle">
      <div class="flex flex-col items-center gap-2 py-4 text-center">
        <UIcon name="i-lucide-line-chart" class="size-8 text-muted" />
        <p class="text-sm font-medium text-highlighted">Пока мало данных</p>
        <p class="max-w-sm text-sm text-muted">
          Позанимайтесь, статистика появится сама: после занятия репетитор разберёт
          ваши фразы, и здесь появятся темы, частота и примеры.
        </p>
        <UButton to="/chat" size="lg" icon="i-lucide-message-circle" class="mt-1">
          Начать занятие
        </UButton>
      </div>
    </UCard>

    <template v-else>
      <ProgressSummaryPanel :overview="overview" />

      <section class="space-y-3" aria-labelledby="progress-topics-title">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="progress-topics-title" class="text-sm font-medium text-highlighted">
            Темы
          </h2>
          <p class="text-xs text-muted">
            «В фокусе» — то, на что репетитор обращает внимание сейчас
          </p>
        </div>

        <div class="space-y-2">
          <div v-for="topic in visibleTopics" :key="topic.code" class="space-y-2">
            <ProgressTopicRow
              :topic="topic"
              :focused="focusCodes.has(topic.code)"
              :expanded="expanded === topic.code"
              @toggle="toggleTopic(topic.code)"
            />
            <ProgressTopicDetail v-if="expanded === topic.code" :topic="topic" />
          </div>
        </div>

        <UButton
          v-if="hiddenCount > 0 || showAll"
          color="neutral"
          variant="ghost"
          size="lg"
          block
          :icon="showAll ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          @click="showAll = !showAll"
        >
          {{ showAll ? 'Свернуть' : `Показать все (${topics.length})` }}
        </UButton>
      </section>
    </template>
  </div>
</template>
