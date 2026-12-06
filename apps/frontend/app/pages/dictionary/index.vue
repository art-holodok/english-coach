<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import {
  LEXEME_PAGE_LIMIT,
  LEXEME_SEARCH_DEBOUNCE_MS,
  LEXEME_SORT_ITEMS,
  LEXEME_SOURCE_FILTER_ITEMS,
  LEXEME_STATUS_FILTER_ITEMS,
  parseSortKey,
  parseSourceFilter,
  parseStatusFilter,
} from '~/utils/dictionary';
import {
  emptyLexemeCounts,
  emptyLexemeList,
  type Lexeme,
  type LexemeList,
} from '~/utils/lexemes';

/**
 * /dictionary — свой словарь: список слов и чанков, ручное добавление, правка.
 *
 * Зачем раздел: слова из чтения раньше можно было только добавлять — увидеть,
 * что уже в словаре, поправить перевод или убрать мусор было негде. Здесь
 * словарь целиком: счётчики, поиск, фильтры, деталь строки (контекст, источник,
 * история оценок) и форма добавления. Отсюда же начинается повторение: слово с
 * переводом сразу получает две карточки (сервер создаёт их сам).
 *
 * Состояние экрана (поиск, фильтры, сортировка) живёт в query-параметрах URL:
 * ссылку можно сохранить, а перезагрузка не сбрасывает фильтры. Поиск дебаунсится
 * (`LEXEME_SEARCH_DEBOUNCE_MS`), чтобы поле не дёргало API на каждую букву.
 *
 * Данные — один `useAsyncData` с ключом от параметров запроса: сервер отдаёт и
 * элементы, и счётчики, и прогресс по карточкам, поэтому клиент ничего не
 * досчитывает и не джойнит (иначе статус расходился бы с сервером).
 *
 * Строка раскрывается на месте: на телефоне это единственный вид без
 * горизонтального скролла, на `lg+` тот же раскрытый вид остаётся читаемым.
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Заголовок вкладки: «Раздел · бренд». Бренд не хардкодим — в проде он
 * настраивается (`BRAND_TITLE`) и приходит из `useBranding()`.
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Словарь · ${brandTitle.value}`) });

const api = useApi();
const route = useRoute();
const router = useRouter();
const toast = useToast();

/* ───────────────────────── состояние фильтров (URL) ───────────────────────── */

/** Что введено в поле поиска (до дебаунса). */
const search = ref(String(route.query.q ?? ''));
/** Что реально уходит в API после паузы в наборе. */
const debouncedSearch = ref(search.value);

// Фильтры — строки из URL; допустимые значения проверяет сервер (`IsIn`),
// клиент лишь нормализует их при чтении, чтобы ссылка с мусором не ломала экран.
const statusFilter = ref<string>(parseStatusFilter(route.query.status));
const sourceFilter = ref<string>(parseSourceFilter(route.query.source));
const sort = ref<string>(parseSortKey(route.query.sort));

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(search, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    debouncedSearch.value = value.trim();
  }, LEXEME_SEARCH_DEBOUNCE_MS);
});
onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer);
});

/** Состояние фильтров — то, что попадает в адресную строку. */
const urlQuery = computed<Record<string, string>>(() => {
  const query: Record<string, string> = {};
  if (debouncedSearch.value) query.q = debouncedSearch.value;
  if (statusFilter.value !== 'all') query.status = statusFilter.value;
  if (sourceFilter.value !== 'all') query.source = sourceFilter.value;
  if (sort.value !== 'created') query.sort = sort.value;
  return query;
});

watch(urlQuery, (value) => {
  const current = route.query as Record<string, unknown>;
  const keys = Object.keys(value);
  const same =
    keys.length === Object.keys(current).length &&
    keys.every((key) => current[key] === value[key]);
  if (same) return;
  void router.replace({ query: value });
});

/** Параметры запроса к API (`query`, `status`, `source`, `sort`, `limit`). */
const apiQuery = computed(() => {
  const params = new URLSearchParams();
  if (debouncedSearch.value) params.set('query', debouncedSearch.value);
  if (statusFilter.value !== 'all') params.set('status', statusFilter.value);
  if (sourceFilter.value !== 'all') params.set('source', sourceFilter.value);
  if (sort.value !== 'created') params.set('sort', sort.value);
  params.set('limit', String(LEXEME_PAGE_LIMIT));
  return params.toString();
});

const { data, status, refresh, error: fetchError } = await useAsyncData<LexemeList>(
  () => `dictionary:${apiQuery.value}`,
  () => api.request<LexemeList>(`/lexemes?${apiQuery.value}`),
  { default: emptyLexemeList },
);

const items = computed(() => data.value?.items ?? []);
const counts = computed(() => data.value?.counts ?? emptyLexemeCounts());
const total = computed(() => data.value?.total ?? 0);

/** Скелетон — только на первой загрузке: смена фильтров список не мигает. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить словарь';
});

/** Есть ли активный фильтр или поиск (для «ничего не найдено» и «сбросить»). */
const hasFilters = computed(
  () =>
    Boolean(debouncedSearch.value) ||
    statusFilter.value !== 'all' ||
    sourceFilter.value !== 'all',
);

/* ───────────────────────── раскрытие строки ───────────────────────── */

const openedId = ref<number | null>(null);
/** Подсветка «это слово уже было» после повторного добавления. */
const duplicateId = ref<number | null>(null);
let duplicateTimer: ReturnType<typeof setTimeout> | null = null;

function setDuplicate(id: number | null): void {
  if (duplicateTimer) clearTimeout(duplicateTimer);
  duplicateId.value = id;
  if (id === null) return;
  duplicateTimer = setTimeout(() => {
    duplicateId.value = null;
  }, 8000);
}

onUnmounted(() => {
  if (duplicateTimer) clearTimeout(duplicateTimer);
});

function toggle(id: number): void {
  openedId.value = openedId.value === id ? null : id;
}

/* ───────────────────────── форма добавления и правки ───────────────────────── */

const formOpen = ref(false);
const formMode = ref<'create' | 'edit'>('create');
const formTarget = ref<Lexeme | null>(null);
const formSaving = ref(false);
const formError = ref<string | null>(null);

function openCreate(): void {
  formMode.value = 'create';
  formTarget.value = null;
  formError.value = null;
  formOpen.value = true;
}

function openEdit(lexeme: Lexeme): void {
  formMode.value = 'edit';
  formTarget.value = lexeme;
  formError.value = null;
  formOpen.value = true;
}

function closeForm(): void {
  if (formSaving.value) return;
  formOpen.value = false;
  formError.value = null;
}

function resetFilters(): void {
  if (searchTimer) clearTimeout(searchTimer);
  search.value = '';
  debouncedSearch.value = '';
  statusFilter.value = 'all';
  sourceFilter.value = 'all';
  sort.value = 'created';
  setDuplicate(null);
}

/**
 * Сохранение формы: `POST` для нового слова, `PATCH` для правки.
 *
 * После добавления фильтры сбрасываются: новое слово должно оказаться наверху
 * списка (как обещает экран), а не спрятаться за активным фильтром «освоенные».
 * Повтор (`existing: true`) — не ошибка: слово уже есть, открываем его и
 * подсвечиваем, чтобы это было видно.
 */
async function submitForm(payload: {
  text: string;
  translation: string;
  context: string;
}): Promise<void> {
  if (formSaving.value) return;
  formSaving.value = true;
  formError.value = null;

  try {
    if (formMode.value === 'edit' && formTarget.value) {
      const updated = await api.request<Lexeme>(`/lexemes/${formTarget.value.id}`, {
        method: 'PATCH',
        body: { translation: payload.translation, context: payload.context },
      });
      formOpen.value = false;
      openedId.value = updated.id;
      toast.add({
        title: 'Сохранено',
        description: `«${updated.text}» — новый перевод уже в карточках`,
        icon: 'i-lucide-check',
        color: 'success',
      });
      await refresh();
      return;
    }

    const item = await api.request<Lexeme>('/lexemes', {
      method: 'POST',
      body: payload,
    });
    formOpen.value = false;

    // Сброс фильтров меняет ключ запроса — тогда список обновится сам, иначе
    // обновляем его вручную. Новое слово должно оказаться наверху списка, а не
    // спрятаться за активным фильтром «освоенные».
    const before = apiQuery.value;
    resetFilters();
    openedId.value = item.id;

    if (item.existing) {
      setDuplicate(item.id);
      toast.add({
        title: 'Это слово уже есть',
        description: `«${item.text}» уже в словаре — открыли существующую запись`,
        icon: 'i-lucide-info',
        color: 'info',
      });
    } else {
      toast.add({
        title: 'Добавлено в словарь',
        description: `«${item.text}» — карточки для повторения готовы`,
        icon: 'i-lucide-book-plus',
        color: 'success',
      });
    }

    if (apiQuery.value === before) await refresh();
  } catch (e: any) {
    formError.value = e?.data?.message || 'Не удалось сохранить — проверьте соединение';
  } finally {
    formSaving.value = false;
  }
}

/* ───────────────────────── удаление ───────────────────────── */

const deleteOpen = ref(false);
const deleteTarget = ref<Lexeme | null>(null);
const deleting = ref(false);
const deleteError = ref<string | null>(null);

function askRemove(lexeme: Lexeme): void {
  deleteTarget.value = lexeme;
  deleteError.value = null;
  deleteOpen.value = true;
}

async function confirmRemove(): Promise<void> {
  const target = deleteTarget.value;
  if (!target || deleting.value) return;

  deleting.value = true;
  deleteError.value = null;
  try {
    await api.request(`/lexemes/${target.id}`, { method: 'DELETE' });
    deleteOpen.value = false;
    deleteTarget.value = null;
    if (openedId.value === target.id) openedId.value = null;
    setDuplicate(null);
    toast.add({
      title: 'Удалено',
      description: `«${target.text}» больше не в словаре — и не вернётся в повторение`,
      icon: 'i-lucide-trash-2',
      color: 'success',
    });
    await refresh();
  } catch (e: any) {
    deleteError.value = e?.data?.message || 'Не удалось удалить — проверьте соединение';
  } finally {
    deleting.value = false;
  }
}

async function reload(): Promise<void> {
  await refresh();
}

/* ───────────────────────── Esc ───────────────────────── */

/**
 * `Esc` закрывает открытый диалог страницы: форму и подтверждение удаления.
 *
 * Почему своими силами: Nuxt UI на каждом совпадении шортката делает
 * `preventDefault()`, а reka-ui закрывает слой только при `!defaultPrevented` —
 * то есть ни шит, ни модалка по `Esc` сами не закроются, пока страница не
 * закроет их сама. Тот же приём — в `cards/index.vue`, `reading/index.vue`,
 * `reading/[id].vue` и `chat/[id].vue`.
 *
 * Шорткат объявлен только пока диалог открыт: пока их нет, `Esc` остаётся
 * слоям reka-ui и оболочке (не отбираем `preventDefault` зря). `usingInput: true` —
 * чтобы `Esc` из поля формы тоже закрывал её.
 */
const dialogOpen = computed(() => formOpen.value || deleteOpen.value);

type PageShortcuts = Record<
  string,
  { usingInput?: boolean | string; handler: () => void }
>;

/** Конфиг шорткатов: пока диалоги закрыты — пустой. */
const pageShortcuts = computed<PageShortcuts>(() => {
  const shortcuts: PageShortcuts = {};
  if (!dialogOpen.value) return shortcuts;

  shortcuts.escape = {
    usingInput: true,
    handler: () => {
      if (deleteOpen.value) {
        // Пока идёт удаление, диалог не закрываем — как и кнопку «Отмена».
        if (!deleting.value) deleteOpen.value = false;
        return;
      }
      closeForm();
    },
  };
  return shortcuts;
});

defineShortcuts(pageShortcuts);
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
          <h1 class="sr-only">Словарь</h1>
          <p class="max-w-xl text-sm text-muted">
            Слова и фразы, которые вы сохранили из книг и добавили сами. Отсюда они
            уходят в повторение: слово с переводом сразу получает карточки.
          </p>
        </div>
        <UButton size="lg" icon="i-lucide-plus" @click="openCreate">Добавить слово</UButton>
      </div>
    </header>

    <!-- Счётчики: всего / новые / в повторении / освоенные -->
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3" aria-label="Счётчики словаря">
      <div class="rounded-xl border border-default bg-elevated/60 p-3">
        <p class="text-xs text-muted">Всего</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counts.total }}</p>
      </div>
      <div class="rounded-xl border border-default bg-elevated/60 p-3">
        <p class="text-xs text-muted">Новые</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counts.new }}</p>
      </div>
      <div class="rounded-xl border border-default bg-elevated/60 p-3">
        <p class="text-xs text-muted">В повторении</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counts.learning }}</p>
      </div>
      <div class="rounded-xl border border-default bg-elevated/60 p-3">
        <p class="text-xs text-muted">Освоенные</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counts.mature }}</p>
      </div>
    </div>

    <!--
      Поиск и фильтры: на телефоне — колонка во всю ширину (поля не сжимаются до
      нечитаемого), с `sm` — строка с переносом: поиск забирает свободное место,
      селекты держат ширину из шкалы (`w-44`/`w-48`), а не из «красивых» пикселей.
    -->
    <div class="flex flex-wrap gap-2">
      <UInput
        v-model="search"
        size="lg"
        icon="i-lucide-search"
        class="w-full sm:min-w-56 sm:flex-1"
        placeholder="Слово или перевод"
        aria-label="Поиск по словарю"
        autocomplete="off"
        :ui="{ trailing: 'pe-1' }"
      >
        <template v-if="search" #trailing>
          <!--
            `size="lg"` + `square` — единственная форма, где кнопка внутри поля
            остаётся 36×36 (иконка `size-5` + `p-2`): дефолтный `md` (32×32) на
            телефоне меньше порога тап-таргета из DESIGN.md §5.
          -->
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="lg"
            square
            aria-label="Очистить поиск"
            @click="search = ''"
          />
        </template>
      </UInput>

      <USelect
        v-model="statusFilter"
        :items="LEXEME_STATUS_FILTER_ITEMS"
        size="lg"
        class="w-full sm:w-44"
        aria-label="Фильтр по статусу"
      />

      <USelect
        v-model="sourceFilter"
        :items="LEXEME_SOURCE_FILTER_ITEMS"
        size="lg"
        class="w-full sm:w-44"
        aria-label="Фильтр по источнику"
      />

      <USelect
        v-model="sort"
        :items="LEXEME_SORT_ITEMS"
        size="lg"
        class="w-full sm:w-48"
        aria-label="Сортировка словаря"
      />
    </div>

    <div v-if="hasFilters" class="flex flex-wrap items-center gap-2 text-xs text-muted">
      <span>Найдено: {{ total }}</span>
      <!--
        Ссылка-действие — вертикальный отступ `lg` (py-2) даёт тап-таргет
        36 px; `px-0` оставляет её текстовой, визуальный вес не меняется.
      -->
      <UButton
        color="neutral"
        variant="link"
        size="lg"
        icon="i-lucide-filter-x"
        class="px-0"
        @click="resetFilters"
      >
        Сбросить фильтры
      </UButton>
    </div>

    <!-- Ошибка загрузки: текст + «Повторить» -->
    <UAlert
      v-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Словарь не загрузился"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: reload },
      ]"
    />

    <!-- Скелетон первой загрузки: те же строки, что и список -->
    <div v-if="!loaded && !loadError" class="space-y-2">
      <USkeleton v-for="i in 5" :key="i" class="h-20 rounded-xl" />
    </div>

    <!-- Пусто: словарь ещё не начат -->
    <UCard
      v-else-if="loaded && counts.total === 0 && !hasFilters"
      :ui="{ body: 'p-8 text-center' }"
    >
      <UIcon name="i-lucide-library-big" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">В словаре пока пусто</p>
      <p class="mx-auto mt-1 max-w-sm text-sm text-muted">
        Добавьте слово или фразу с переводом — и оно появится в повторении. Или
        читайте книгу: слова сохраняются из читалки одним нажатием.
      </p>
      <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
        <UButton icon="i-lucide-plus" size="lg" @click="openCreate">Добавить слово</UButton>
        <UButton
          to="/reading"
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-book-open"
        >
          Перейти в чтение
        </UButton>
      </div>
    </UCard>

    <!-- Пусто после фильтра: не «заглушка», а выход -->
    <UCard
      v-else-if="loaded && items.length === 0 && hasFilters"
      :ui="{ body: 'p-8 text-center' }"
    >
      <UIcon name="i-lucide-search-x" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">
        {{ debouncedSearch ? 'Ничего не найдено' : 'Под фильтр ничего не подходит' }}
      </p>
      <p class="mx-auto mt-1 max-w-sm text-sm text-muted">
        <template v-if="debouncedSearch">
          По запросу «{{ debouncedSearch }}» в словаре ничего нет. Проверьте слово или
          измените фильтры.
        </template>
        <template v-else>
          В этом статусе или источнике слов пока нет — попробуйте другой фильтр.
        </template>
      </p>
      <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-filter-x"
          @click="resetFilters"
        >
          Сбросить фильтры
        </UButton>
        <UButton icon="i-lucide-plus" size="lg" @click="openCreate">Добавить слово</UButton>
      </div>
    </UCard>

    <!-- Список -->
    <div v-else-if="loaded" class="space-y-2">
      <ul class="space-y-2">
        <DictionaryLexemeRow
          v-for="lexeme in items"
          :key="lexeme.id"
          :lexeme="lexeme"
          :open="openedId === lexeme.id"
          :duplicate="duplicateId === lexeme.id"
          @toggle="toggle"
          @edit="openEdit"
          @remove="askRemove"
        />
      </ul>

      <p v-if="total > items.length" class="text-xs text-muted">
        Показано {{ items.length }} из {{ total }} — уточните поиск, чтобы сузить список.
      </p>
    </div>

    <!-- Форма: UDrawer на телефоне, UModal на десктопе -->
    <DictionaryFormDialog
      v-model:open="formOpen"
      :mode="formMode"
      :lexeme="formTarget"
      :saving="formSaving"
      :error="formError"
      @submit="submitForm"
      @cancel="closeForm"
    />

    <!-- Подтверждение удаления: модальный диалог, а не браузерный confirm() -->
    <UModal
      v-model:open="deleteOpen"
      title="Удалить слово?"
      :description="`«${deleteTarget?.text ?? ''}» уйдёт из словаря и из повторения.`"
      :close="{ size: 'lg' }"
      @after:leave="deleteTarget = null"
    >
      <template #body>
        <div class="space-y-3">
          <p class="text-sm text-muted">
            Карточки этого слова перестанут появляться в повторении. История оценок
            останется в базе — вернуть слово можно только добавлением заново.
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
            @click="confirmRemove"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>
