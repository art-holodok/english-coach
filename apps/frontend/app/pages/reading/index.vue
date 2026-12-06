<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import type { BookListItem } from '~/utils/reading';

/**
 * /reading — библиотека книг.
 *
 * Что даёт: одна страница, где видно, что уже загружено, сколько прочитано и
 * что читать дальше. Загрузка — здесь же: выбрать файл (или перетащить на
 * десктоп) и книга сразу разбирается на главы на сервере.
 *
 * Состояния экрана: скелетоны пока грузим, приглашение «загрузите первую книгу»
 * когда пусто, `UAlert` при ошибке, список карточек когда есть книги. Данные —
 * из одного `useAsyncData` (обновление — `refresh()`, а не копия в `ref`).
 *
 * Свежесть данных: свой `getCachedData` здесь НЕ нужен и вреден. Дефолт Nuxt уже
 * даёт то, что надо: при гидрации берёт данные из SSR-payload (сервер и клиент
 * рисуют одно и то же — без mismatch), а при каждом клиентском заходе на
 * страницу кеша нет и запрос идёт заново (проценты меняются в читалке).
 * Переопределение `getCachedData: () => undefined` ломало именно гидрацию: ref
 * данных инициализировался значением `default` (пустой список), а повторный
 * запрос Nuxt не делал, потому что данные в payload есть, — в итоге после
 * гидрации библиотека показывала «Загрузите первую книгу».
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Заголовок вкладки: «Раздел · бренд». Бренд не хардкодим — в проде он
 * настраивается (`BRAND_TITLE`) и приходит из `useBranding()`.
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Чтение · ${brandTitle.value}`) });

const api = useApi();
const error = ref<string | null>(null);

/** Доступ к выбору файла из пустого состояния («Выбрать файл» — то же действие). */
const uploadRef = ref<{ openPicker: () => void } | null>(null);

const { data, status, refresh } = await useAsyncData<{ items: BookListItem[] }>(
  'reading-library',
  () => api.request<{ items: BookListItem[] }>('/books'),
  { default: () => ({ items: [] }) },
);

const books = computed<BookListItem[]>(() => data.value?.items ?? []);
const loading = computed(() => status.value === 'pending');

/**
 * Книга, которую читали последней: у неё единственная primary-кнопка на экране
 * (`DESIGN.md` §2 — один акцент на экран). Остальные карточки — нейтральные.
 * Если ничего ещё не начато, акцент достаётся первой книге списка.
 */
const continueId = computed<number | null>(() => {
  const started = books.value.filter((book) => book.percent > 0.4);
  if (started.length === 0) return books.value[0]?.id ?? null;

  return started.reduce((latest, book) =>
    Date.parse(book.updatedAt) > Date.parse(latest.updatedAt) ? book : latest,
  ).id;
});

async function reload(): Promise<void> {
  try {
    await refresh();
  } catch {
    error.value = 'Не удалось обновить библиотеку';
  }
}

function onUploaded(): void {
  error.value = null;
  void reload();
}

/** Книга, для которой открыт диалог удаления (`null` — диалог закрыт). */
const pendingDelete = ref<BookListItem | null>(null);
const deleteOpen = ref(false);
const deleting = ref(false);

function askDelete(book: BookListItem): void {
  error.value = null;
  pendingDelete.value = book;
  deleteOpen.value = true;
}

/**
 * `Esc` закрывает диалог удаления — и только пока он открыт.
 *
 * Почему своими силами: Nuxt UI на каждом совпадении шортката делает
 * `preventDefault()`, а reka-ui закрывает слой только при `!defaultPrevented` —
 * то есть сама модалка по `Esc` не закроется. Почему условно: пока закрывать
 * нечего, `Esc` не перехватываем — иначе он не доходил бы до слоёв оболочки
 * (панель «Настройки вида» в шапке, `ThemePanel`).
 */
type PageShortcuts = Record<string, { handler: () => void }>;

const pageShortcuts = computed<PageShortcuts>(() => {
  if (!deleteOpen.value) return {} as PageShortcuts;

  return {
    escape: {
      handler: () => {
        // Пока идёт удаление, диалог не закрываем — как и кнопку «Отмена».
        if (!deleting.value) deleteOpen.value = false;
      },
    },
  };
});

defineShortcuts(pageShortcuts);

async function removeBook(): Promise<void> {
  const book = pendingDelete.value;
  if (!book || deleting.value) return;

  deleting.value = true;
  try {
    await api.request(`/books/${book.id}`, { method: 'DELETE' });
    await reload();
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось удалить книгу';
  } finally {
    // Диалог закрываем в любом случае: при ошибке её текст виден на странице,
    // а не за подложкой модалки.
    deleting.value = false;
    deleteOpen.value = false;
  }
}
</script>

<template>
  <!-- Ритм DESIGN.md §4: описание → 16px (space-y-4) → контент. Название раздела
       живёт в шапке оболочки, в контенте остаётся только скрытый `h1`. -->
  <div class="w-full space-y-4">
    <!-- Один `h1` раздела, визуально скрытый: крупного названия над описанием нет,
         первый видимый текст — описание (DESIGN.md §4). -->
    <header>
      <h1 class="sr-only">Чтение</h1>
      <p class="max-w-xl text-sm text-muted">
        Книги на английском с сохранением позиции: продолжайте с того места, где
        остановились, — на любом устройстве.
      </p>
    </header>

    <ReadingUploadZone ref="uploadRef" @uploaded="onUploaded" />

    <UAlert
      v-if="error"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Ошибка"
      :description="error"
    />

    <UAlert
      v-if="status === 'error'"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Библиотека недоступна"
      description="Обновите страницу чуть позже."
    />

    <!-- Загрузка: скелетоны той же формы, что и карточки книг -->
    <div v-if="loading && books.length === 0" class="space-y-3">
      <USkeleton v-for="i in 3" :key="i" class="h-28 rounded-2xl" />
    </div>

    <!-- Пусто: приглашение + понятное действие -->
    <UCard v-else-if="books.length === 0" :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-book-dashed" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">Загрузите первую книгу</p>
      <p class="mx-auto mt-1 max-w-sm text-sm text-muted">
        Подойдёт EPUB или FB2 на английском. Книга появится здесь, а прогресс
        чтения будет сохраняться автоматически.
      </p>
      <UButton class="mt-4" icon="i-lucide-file-plus-2" @click="uploadRef?.openPicker()">
        Выбрать файл
      </UButton>
    </UCard>

    <div v-else class="space-y-3">
      <div class="flex items-center justify-between">
        <p class="text-xs uppercase tracking-wider text-muted">Книги</p>
        <p class="text-xs text-muted">{{ books.length }}</p>
      </div>

      <ReadingBookCard
        v-for="book in books"
        :key="book.id"
        :book="book"
        :primary="book.id === continueId"
        @delete="askDelete"
      />
    </div>

    <!--
      Подтверждение удаления — модальный диалог, а не браузерный `confirm()`:
      он в теме оформления (токены, тёмная тема), с заголовком и описанием,
      фокус-ловушкой и `Esc` на закрытие; деструктивная кнопка требует явного
      клика (автофокус достаётся не ей).
    -->
    <UModal
      v-model:open="deleteOpen"
      title="Удалить книгу?"
      :description="`«${pendingDelete?.title ?? ''}» больше не появится в библиотеке.`"
      :close="{ size: 'lg' }"
      @after:leave="pendingDelete = null"
    >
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
            @click="removeBook"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>
