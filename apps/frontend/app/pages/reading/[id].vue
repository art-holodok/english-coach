<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useReaderPrefs } from '~/composables/useReaderPrefs';
import { chapterLabel, type BookDetail, type ChapterPayload } from '~/utils/reading';

/**
 * /reading/:id — читалка.
 *
 * Одна колонка текста с комфортной мерой (не шире 68ch), навигация по главам,
 * оглавление (селект на десктопе, выезжающая панель на телефоне), настройки
 * типографики и автосохранение позиции.
 *
 * Прогресс хранится как «глава + смещение в символах текста», а не как
 * `scrollTop`: пиксели зависят от кегля и ширины окна, а символы — нет, поэтому
 * позиция одинаково открывается на телефоне и на ноутбуке. Сохранение —
 * с задержкой ~2.5 с после прокрутки, при смене главы и при уходе со страницы.
 *
 * Свежесть данных: оба `useAsyncData` живут на дефолтном кеше Nuxt. При
 * гидрации он берёт данные из SSR-payload (сервер и клиент рисуют одно и то же),
 * а при каждом клиентском заходе кеша нет и запрос идёт заново — поэтому
 * «Продолжить» ведёт на сохранённую главу, а не на прошлую.
 * Свой `getCachedData: () => undefined` ломал именно гидрацию: ref данных
 * инициализировался `default`-значением (`null`), а повторного запроса Nuxt не
 * делал (данные в payload есть), — после гидрации читалка показывала «Не удалось
 * открыть книгу» и расходилась с SSR по разметке.
 */
definePageMeta({ middleware: ['auth', 'shell'] });

const route = useRoute();
const api = useApi();
const id = Number(route.params.id);

const { prefs, update: updatePrefs, reset: resetPrefs } = useReaderPrefs();

const { data: book, status: bookStatus } = await useAsyncData<BookDetail | null>(
  `reading-book-${id}`,
  () => api.request<BookDetail>(`/books/${id}`),
  { default: () => null },
);

const chapters = computed(() => book.value?.chapters ?? []);
const totalChapters = computed(() => chapters.value.length);

/** Текущая глава: стартуем с сохранённой позиции, а не с начала книги. */
const chapterIndex = ref(
  Math.min(
    book.value?.progress?.chapterIndex ?? 0,
    Math.max(0, (book.value?.chapters.length ?? 1) - 1),
  ),
);

const {
  data: chapter,
  status: chapterStatus,
  error: chapterError,
} = await useAsyncData<ChapterPayload | null>(
  `reading-chapter-${id}`,
  () => api.request<ChapterPayload>(`/books/${id}/chapters/${chapterIndex.value}`),
  {
    watch: [chapterIndex],
    default: () => null,
  },
);

/* ───────────────────────── навигация и оглавление ───────────────────────── */

const tocOpen = ref(false);
const settingsOpen = ref(false);

const chapterItems = computed(() =>
  chapters.value.map((chapter) => ({ label: chapterLabel(chapter), value: chapter.index })),
);

const canPrev = computed(() => chapterIndex.value > 0);
const canNext = computed(() => chapterIndex.value + 1 < totalChapters.value);

/**
 * Ширина колонки страницы = мера текста.
 *
 * Мера задаётся пользователем в символах (`prefs.width` ch) при его кегле
 * (`prefs.fontSize`), поэтому шапка, полоса прогресса и пейджер получают ту же
 * пару значений, что и `ReadingTextBody`: края обвязки совпадают с краями текста
 * на любой ширине окна. Значения — пользовательские настройки, а не токены,
 * поэтому inline-стиль (так же, как в `TextBody.vue`).
 */
const columnStyle = computed(() => ({
  maxWidth: `${prefs.value.width}ch`,
  fontSize: `${prefs.value.fontSize}px`,
}));

/**
 * Метрика колонки: у `ch` ширина зависит от шрифта, поэтому обвязка берёт ту же
 * гарнитуру, что и текст книги (с засечками или без). Иначе в режиме засечек
 * края шапки и пейджера разъезжаются с колонкой текста на 75px (18px, 62ch).
 * Подписи интерфейса внутри обвязки остаются в Rubik — явный `font-sans`.
 */
const columnFont = computed(() => (prefs.value.serif ? 'font-serif' : 'font-sans'));

function goToChapter(index: number): void {
  tocOpen.value = false;
  if (index < 0 || index >= totalChapters.value || index === chapterIndex.value) return;

  // Сохраняем позицию уходящей главы до переключения.
  void saveProgress(true);
  pendingOffset.value = null;
  chapterIndex.value = index;
  if (import.meta.client) window.scrollTo({ top: 0 });
}

/* ───────────────────────── позиция и прогресс ───────────────────────── */

/** Хост текста главы: по нему считаем долю прокрутки. */
const articleHost = ref<HTMLElement | null>(null);

/** Сколько процентов прочитано — для полосы прогресса под шапкой. */
const livePercent = ref(book.value?.progress?.percent ?? 0);

/** Куда встать после загрузки главы (символы); `null` — в начало. */
const pendingOffset = ref<number | null>(
  book.value && book.value.progress.chapterIndex === chapterIndex.value
    ? book.value.progress.charOffset
    : null,
);

/** Доля прокрутки внутри текста главы: 0 — начало, 1 — конец. */
function scrollRatio(): number {
  if (!import.meta.client) return 0;
  const host = articleHost.value;
  if (!host) return 0;

  const rect = host.getBoundingClientRect();
  const top = rect.top + window.scrollY;
  const span = Math.max(0, rect.height - window.innerHeight);
  if (span <= 0) return 0;

  return Math.min(1, Math.max(0, (window.scrollY - top) / span));
}

/** Процент по главам: `(глава + доля прокрутки) / всего глав`. */
function computePercent(ratio: number, index = chapterIndex.value): number {
  const total = totalChapters.value || 1;
  const value = ((index + ratio) / total) * 100;
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

const SAVE_DELAY_MS = 2500;

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastSavedKey = '';

function buildPayload() {
  const ratio = scrollRatio();
  return {
    chapterIndex: chapterIndex.value,
    charOffset: Math.round(ratio * (chapter.value?.length ?? 0)),
    percent: computePercent(ratio),
  };
}

async function saveProgress(force = false): Promise<void> {
  if (!import.meta.client || !book.value) return;

  const payload = buildPayload();
  const key = JSON.stringify(payload);
  if (!force && key === lastSavedKey) return;
  lastSavedKey = key;

  try {
    await api.request(`/books/${id}/progress`, {
      method: 'PATCH',
      body: payload,
      // keepalive — чтобы запрос дожил до закрытия вкладки/ухода со страницы.
      keepalive: true,
    });
  } catch {
    // Сеть пропала или вкладку закрыли: позиция догонит при следующей прокрутке.
  }
}

function scheduleSave(): void {
  if (!import.meta.client) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveProgress();
  }, SAVE_DELAY_MS);
}

function onScroll(): void {
  livePercent.value = computePercent(scrollRatio());
  scheduleSave();
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') void saveProgress(true);
}

function onPageHide(): void {
  void saveProgress(true);
}

/** Встаём на сохранённую позицию (после отрисовки главы) или в начало. */
async function applyPosition(): Promise<void> {
  if (!import.meta.client) return;
  await nextTick();

  const host = articleHost.value;
  if (!host) return;

  const offset = pendingOffset.value;
  pendingOffset.value = null;

  if (offset === null) {
    window.scrollTo({ top: 0 });
    return;
  }

  const length = chapter.value?.length ?? 0;
  const ratio = length > 0 ? Math.min(1, Math.max(0, offset / length)) : 0;
  const rect = host.getBoundingClientRect();
  const top = rect.top + window.scrollY;
  const span = Math.max(0, rect.height - window.innerHeight);

  window.scrollTo({ top: top + ratio * span });
  livePercent.value = computePercent(ratio);
}

// Смена главы (и первая загрузка после гидрации) — вернуть позицию или начало.
watch([chapter, chapterStatus], () => {
  if (chapterStatus.value === 'success') void applyPosition();
});

onMounted(() => {
  void applyPosition();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibilityChange);
});

onBeforeUnmount(() => {
  if (saveTimer) clearTimeout(saveTimer);
  window.removeEventListener('scroll', onScroll);
  window.removeEventListener('pagehide', onPageHide);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  void saveProgress(true);
});

/**
 * Esc закрывает оглавление. Стрелки и PageDown не перехватываем — это штатная
 * прокрутка браузера, и ломать её своими обработчиками нельзя (`DESIGN.md` §3).
 */
defineShortcuts({
  escape: () => {
    tocOpen.value = false;
  },
});
</script>

<template>
  <div v-if="!book" class="mx-auto w-full max-w-3xl space-y-4">
    <div v-if="bookStatus === 'pending'" class="space-y-2">
      <USkeleton class="h-6 w-40" />
      <USkeleton v-for="i in 10" :key="i" class="h-4" />
    </div>

    <template v-else>
      <UAlert
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        title="Не удалось открыть книгу"
        description="Возможно, она удалена. Вернитесь в библиотеку и выберите другую."
      />
      <UButton to="/reading" icon="i-lucide-arrow-left" color="neutral" variant="outline">
        В библиотеку
      </UButton>
    </template>
  </div>

  <div v-else class="mx-auto w-full space-y-6" :class="columnFont" :style="columnStyle">
    <!-- Шапка: назад, книга, оглавление, настройки -->
    <div class="space-y-3 font-sans">
      <UButton
        to="/reading"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        size="lg"
      >
        Библиотека
      </UButton>

      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-lg font-semibold tracking-tight text-highlighted">{{ book.title }}</h1>
          <p class="truncate text-sm text-muted">{{ book.author || 'Автор не указан' }}</p>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <!-- Десктоп: выбор главы; на телефоне его заменяет панель оглавления -->
          <USelect
            :model-value="chapterIndex"
            :items="chapterItems"
            size="lg"
            class="hidden w-64 lg:block"
            aria-label="Глава"
            @update:model-value="(value) => goToChapter(Number(value))"
          />

          <UButton
            class="lg:hidden"
            icon="i-lucide-list"
            color="neutral"
            variant="outline"
            size="lg"
            @click="tocOpen = true"
          >
            Оглавление
          </UButton>

          <UPopover v-model:open="settingsOpen">
            <UButton
              icon="i-lucide-type"
              color="neutral"
              variant="outline"
              size="lg"
              aria-label="Настройки чтения"
            >
              <span class="hidden sm:inline">Настройки</span>
            </UButton>
            <template #content>
              <div class="w-72 p-4">
                <ReadingSettingsPanel :prefs="prefs" @update="updatePrefs" @reset="resetPrefs" />
              </div>
            </template>
          </UPopover>
        </div>
      </div>

      <div class="flex items-center gap-3">
        <UProgress :model-value="livePercent" size="xs" class="flex-1" aria-label="Прочитано" />
        <span class="shrink-0 text-xs text-muted">
          Глава {{ chapterIndex + 1 }} из {{ totalChapters }} · {{ Math.round(livePercent) }}%
        </span>
      </div>
    </div>

    <!-- Оглавление на телефоне и планшете -->
    <USlideover v-model:open="tocOpen" title="Оглавление" :close="{ size: 'lg' }">
      <template #body>
        <ReadingChapterList :chapters="chapters" :current="chapterIndex" @select="goToChapter" />
      </template>
    </USlideover>

    <UAlert
      v-if="chapterError"
      class="font-sans"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Глава не загрузилась"
      description="Попробуйте выбрать другую главу или обновить страницу."
    />

    <!-- Скелетон первой главы: та же форма, что и текст -->
    <div v-if="!chapter && chapterStatus === 'pending'" class="mx-auto w-full max-w-prose space-y-2">
      <USkeleton class="h-6 w-48" />
      <USkeleton v-for="i in 10" :key="i" class="h-4" />
      <USkeleton class="h-4 w-2/3" />
    </div>

    <div ref="articleHost">
      <ReadingTextBody v-if="chapter" :html="chapter.html" :title="chapter.title" :prefs="prefs" />
    </div>

    <!-- Навигация по главам -->
    <div class="flex items-center justify-between gap-2 border-t border-default pt-4 font-sans">
      <UButton
        icon="i-lucide-chevron-left"
        color="neutral"
        variant="outline"
        size="lg"
        :disabled="!canPrev"
        @click="goToChapter(chapterIndex - 1)"
      >
        Назад
      </UButton>

      <UButton
        trailing-icon="i-lucide-chevron-right"
        color="neutral"
        variant="outline"
        size="lg"
        :disabled="!canNext"
        @click="goToChapter(chapterIndex + 1)"
      >
        Вперёд
      </UButton>
    </div>
  </div>
</template>
