<script setup lang="ts">
import { useActivityTime } from '~/composables/useActivityTime';
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { useReaderPrefs } from '~/composables/useReaderPrefs';
import { chapterLabel, type BookDetail, type ChapterPayload } from '~/utils/reading';
import { emptyLexemeList, lexemeKey, type Lexeme, type LexemeList } from '~/utils/lexemes';
import type { WordLookupState, WordPick } from '~/utils/lookup';
import {
  TranslationError,
  cachedTranslation,
  requestTranslation,
  translationErrorText,
} from '~/utils/translation';
import {
  DICT_ATTRIBUTION,
  DictError,
  compactDictTranslation,
  lookupWord,
  resetDictionaryCache,
} from '~/utils/stardict';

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
 * Время чтения меряется как остальные разделы (`useActivityTime('reading')`,
 * этап 9): видимая вкладка, без простоя, `sendBeacon` на уходе. Дочитанные
 * главы при этом пишет не клиент, а сервер (`BooksService.saveProgress`) — в
 * журнал `reading_events` при переходе `chapterIndex` вперёд.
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

/**
 * Бренд для заголовка вкладки — из `useBranding()` (не хардкодим: в проде он
 * настраивается `BRAND_TITLE`). Вызов — до первых `await`: композабл внутри
 * работает с `useAsyncData`.
 */
const { title: brandTitle } = useBranding();

/**
 * Замер времени в разделе `reading` — до первых `await` (композабл вешает
 * `onMounted`/`onBeforeUnmount`, после `await` активного экземпляра уже нет).
 * Правила те же, что у остальных модулей: видимая вкладка, простой, `sendBeacon`.
 */
useActivityTime('reading');

const route = useRoute();
const api = useApi();
const id = Number(route.params.id);

const { prefs, update: updatePrefs, reset: resetPrefs } = useReaderPrefs();

const { data: book, status: bookStatus } = await useAsyncData<BookDetail | null>(
  `reading-book-${id}`,
  () => api.request<BookDetail>(`/books/${id}`),
  { default: () => null },
);

/**
 * Заголовок вкладки — по содержимому экрана (название книги), а не по имени
 * раздела: имя раздела остаётся в кнопке «Библиотека».
 */
useHead({
  title: computed(() => {
    const name = book.value?.title?.trim();
    return name ? `Чтение · ${name} · ${brandTitle.value}` : `Чтение · ${brandTitle.value}`;
  }),
});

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

/* ───────────────────────── слово в контексте ───────────────────────── */

/**
 * Перевод слова из локального словаря + сохранение в `lexemes`.
 *
 * Никаких сетевых словарей: словарь читается из статики браузером
 * (`utils/stardict.ts`), сервис-воркер держит его в кэше — после первого
 * открытия читалки перевод работает офлайн. Сеть нужна только для сохранения
 * слова (`POST /api/lexemes`).
 */
const toast = useToast();

/** Слова, уже добавленные в этой сессии (свежие сверху) — чтобы статус менялся сразу. */
const addedLexemes = ref<Lexeme[]>([]);

const { data: lexemeList } = await useAsyncData<LexemeList>(
  'reading-lexemes',
  () => api.request<LexemeList>('/lexemes?limit=200'),
  { default: emptyLexemeList },
);

/** Словарь по ключу слова: поповер по нему понимает, «уже есть» или «новое». */
const savedByText = computed(() => {
  const map = new Map<string, Lexeme>();
  for (const item of [...addedLexemes.value, ...(lexemeList.value?.items ?? [])]) {
    const key = lexemeKey(item.text);
    if (!map.has(key)) map.set(key, item);
  }
  return map;
});

/** Телефон — поповер заменяется на выдвижную панель снизу (там же видно выделение). */
const isPhone = ref(false);
let phoneQuery: MediaQueryList | null = null;
function onPhoneChange(event: MediaQueryListEvent): void {
  isPhone.value = event.matches;
}

const popoverOpen = ref(false);
const drawerOpen = ref(false);

/** К чему привязывать поповер: снимок рамки выделения (virtual element для reka-ui). */
const anchor = ref<{ getBoundingClientRect: () => DOMRect } | null>(null);

/** Тело шита: сюда переносим фокус при открытии (см. `watch(drawerOpen)`). */
const drawerBody = ref<HTMLElement | null>(null);

/** Что выбрали: слово/фраза, предложение и смещение в тексте главы. */
const picked = ref<WordPick | null>(null);

const dictState = ref<WordLookupState>('loading');
const dictArticle = ref<{ headword: string; html: string } | null>(null);
const dictError = ref<string | null>(null);
const adding = ref(false);

/** Номер запроса: ответ устаревшего поиска не должен перебить свежий. */
let lookupId = 0;

/** Сохранённое слово для текущего выделения (null — ещё не добавляли). */
const savedLexeme = computed<Lexeme | null>(() => {
  if (!picked.value) return null;
  return savedByText.value.get(lexemeKey(picked.value.word)) ?? null;
});

async function runLookup(word: string): Promise<void> {
  const current = ++lookupId;
  dictState.value = 'loading';
  dictArticle.value = null;
  dictError.value = null;

  try {
    const result = await lookupWord(word);
    if (current !== lookupId) return;

    if (result.status === 'found') {
      dictArticle.value = { headword: result.headword, html: result.html };
      dictState.value = 'found';
    } else {
      dictState.value = 'notfound';
    }
  } catch (error) {
    if (current !== lookupId) return;
    dictState.value = 'error';
    dictError.value =
      error instanceof DictError ? error.message : 'Словарь недоступен — проверьте соединение';
  }
}

/**
 * Последнее закрытое слово — чтобы отличить «повторный тап» от «новый тап».
 *
 * Тап вне поповера закрывает его ещё на `pointerdown`, а наше слово приходит
 * на `pointerup`. Без этой памяти повторный тап по тому же слову выглядел бы
 * как новый и поповер бы просто переоткрылся.
 */
let lastPick: { word: string; offset: number; at: number } | null = null;

/** Закрыть поповер и снять выделение слова. */
function closeLookup(remember = true): void {
  if (remember && picked.value) {
    lastPick = {
      word: picked.value.word.toLowerCase(),
      offset: picked.value.offset,
      at: Date.now(),
    };
  } else {
    lastPick = null;
  }

  popoverOpen.value = false;
  drawerOpen.value = false;
  picked.value = null;
  anchor.value = null;
  resetSentenceTranslation();
}

/**
 * `Esc` закрывает оглавление и поповер слова — но только пока есть что закрывать.
 * Стрелки и PageDown не перехватываем — это штатная прокрутка браузера, и ломать
 * её своими обработчиками нельзя (`DESIGN.md` §3).
 *
 * Почему условно: Nuxt UI на каждом совпадении шортката делает `preventDefault()`,
 * а reka-ui закрывает слой лишь при `!defaultPrevented`. Безусловный `escape`
 * съедал бы клавишу у слоёв оболочки — например, панель «Настройки вида» в шапке
 * (`ThemePanel`) не закрывалась бы с клавиатуры (критерий 13 задачи
 * `03_theme_profiles_server`). Пока закрывать нечего, `Esc` остаётся им.
 */
const escapeShortcuts = computed(() =>
  tocOpen.value || popoverOpen.value || drawerOpen.value
    ? {
        escape: {
          handler: () => {
            tocOpen.value = false;
            closeLookup(false);
          },
        },
      }
    : {},
);

defineShortcuts(escapeShortcuts);

/**
 * Пользователь ткнул в слово или выделил фразу.
 *
 * Повторный тап по тому же слову закрывает поповер (а не переоткрывает его на
 * том же слове): «то же слово» — то же смещение в главе и тот же текст.
 */
function onPick(pick: WordPick): void {
  const word = pick.word.toLowerCase();
  const previous = lastPick;
  lastPick = null;

  const sameAsLast =
    previous !== null && previous.offset === pick.offset && previous.word === word &&
    Date.now() - previous.at < 700;

  if (sameAsLast) {
    closeLookup(false);
    return;
  }

  picked.value = pick;
  anchor.value = { getBoundingClientRect: () => pick.rect };

  // Текст книги не фокусируемый, а шит/поповер при закрытии возвращают фокус
  // туда, где он был до открытия (`FocusScope` в reka-ui). Ставим его на текст
  // главы заранее — иначе после закрытия фокус улетает на `BODY`, и Tab
  // начинает обход страницы с её начала.
  if (import.meta.client) articleHost.value?.focus({ preventScroll: true });

  if (isPhone.value) drawerOpen.value = true;
  else popoverOpen.value = true;

  // Другое слово — другое предложение: старый перевод к нему не относится.
  resetSentenceTranslation();

  void runLookup(pick.word);
}

/**
 * Перенос фокуса в шит при открытии.
 *
 * `UDrawer` построен на `vaul-vue`, а тот намеренно отменяет автофокус reka-ui
 * (`onOpenAutoFocus` с `prevent` — чтобы на телефоне не выезжала клавиатура).
 * Без своего фокуса `activeElement` остаётся `BODY`, и Tab уводит в страницу за
 * шитом. Поэтому фокусируем тело шита (`tabindex="-1"`): дальше Tab идёт по его
 * кнопкам, а экранный диктор читает заголовок диалога.
 *
 * Контент шита живёт в портале и монтируется только при открытии — ждём тик
 * и кадр, чтобы элемент уже был в DOM.
 */
watch(drawerOpen, async (open) => {
  if (!open || !import.meta.client) return;
  await nextTick();
  requestAnimationFrame(() => drawerBody.value?.focus({ preventScroll: true }));
});

/** «Повторить» после ошибки загрузки словаря. */
async function retryLookup(): Promise<void> {
  resetDictionaryCache();
  if (picked.value) await runLookup(picked.value.word);
}

/**
 * Добавить слово в словарь (`POST /api/lexemes`).
 *
 * Перевод — компактный текст из статьи словаря (`compactDictTranslation`: русские
 * значения без HTML, до 300 символов), а не статья целиком: в `lexemes` нужно
 * слово с переводом, а не 1–5 КБ разметки, из-за которой в поповере состояние
 * «В словаре ✓» снова вырастало на весь экран. Контекст — предложение, в котором
 * встретилось слово, смещение — позиция выделения в тексте главы. Повторный тап и
 * повторная отправка дубликат не создают: бэкенд отвечает 200.
 */
async function addToDictionary(): Promise<void> {
  if (!picked.value || adding.value) return;

  // Слово или короткая фраза: выделенный абзац в словарь не сохраняем.
  if (picked.value.word.length > 255) {
    toast.add({
      title: 'Слишком длинный фрагмент',
      description: 'Выделите слово или короткую фразу — остальное сохранить нельзя',
      icon: 'i-lucide-circle-alert',
      color: 'warning',
    });
    return;
  }

  adding.value = true;
  try {
    const item = await api.request<Lexeme>('/lexemes', {
      method: 'POST',
      body: {
        text: picked.value.word,
        translation: dictArticle.value ? compactDictTranslation(dictArticle.value.html) : null,
        context: picked.value.sentence || picked.value.word,
        sourceBookId: id,
        sourceChapterIndex: chapterIndex.value,
        sourceOffset: picked.value.offset,
      },
    });

    addedLexemes.value = [item, ...addedLexemes.value];
    toast.add({
      title: 'Добавлено в словарь',
      description: `«${item.text}» — повторим позже вместе с карточками`,
      icon: 'i-lucide-book-plus',
      color: 'success',
    });
  } catch {
    toast.add({
      title: 'Не удалось добавить слово',
      description: 'Проверьте соединение и попробуйте ещё раз',
      icon: 'i-lucide-circle-alert',
      color: 'error',
    });
  } finally {
    adding.value = false;
  }
}

/* ───────────────────────── перевод предложения ───────────────────────── */

/**
 * Перевод предложения из поповера слова (`POST /api/translate`).
 *
 * Почему отдельно от словаря: слово переводит офлайн-словарь StarDict (мгновенно,
 * без сети), а предложение — модель на сервере, и фрагмент уходит провайдеру
 * только по действию владельца. Состояние живёт здесь, в поповере — только вид.
 *
 * Поведение:
 *  - перевод запрашивается один раз на предложение, дальше берётся из клиентского
 *    кэша (`utils/translation.ts`) — повторный тап по тому же слову не тратит токены;
 *  - ошибка шлюза показывается русским текстом с «Повторить», `loading` снимается
 *    при любом исходе — поповер не залипает;
 *  - «Скрыть» прячет перевод, но не забывает его: вернуть можно тем же нажатием.
 */
type SentenceTranslationState = 'idle' | 'loading' | 'ready' | 'error';

const sentenceState = ref<SentenceTranslationState>('idle');
const sentenceText = ref('');
const sentenceError = ref('');
const sentenceVisible = ref(false);

/** Предложение для перевода — из текущего выделения (у фразы тоже есть контекст). */
const pickedSentence = computed(() => picked.value?.sentence?.trim() ?? '');

/** Сбросить перевод предложения: он относится к конкретному месту в главе. */
function resetSentenceTranslation(): void {
  sentenceState.value = 'idle';
  sentenceText.value = '';
  sentenceError.value = '';
  sentenceVisible.value = false;
}

/** Запросить перевод предложения (кэш → сервер). Ошибка — текстом, не исключением. */
async function translateSentence(): Promise<void> {
  const sentence = pickedSentence.value;
  if (!sentence) return;

  const remembered = cachedTranslation('sentence', sentence);
  if (remembered) {
    sentenceText.value = remembered;
    sentenceState.value = 'ready';
    sentenceError.value = '';
    sentenceVisible.value = true;
    return;
  }

  sentenceState.value = 'loading';
  sentenceError.value = '';
  sentenceVisible.value = true;

  try {
    const result = await requestTranslation('sentence', sentence);
    sentenceText.value = result.translation;
    sentenceState.value = 'ready';
  } catch (error) {
    // Любой исход, кроме успеха, снимает loading: кнопка не залипает в спиннере.
    const code = error instanceof TranslationError ? error.code : null;
    const fallback = error instanceof TranslationError ? error.message : null;
    sentenceError.value = translationErrorText(code, fallback);
    sentenceState.value = 'error';
  }
}

/**
 * Кнопка «Перевести предложение» / «Скрыть».
 *
 * Пока перевода нет (или была ошибка) — переводим (ошибка = повтор). Когда
 * перевод есть — кнопка прячет и показывает его, без нового запроса.
 */
function toggleSentenceTranslation(): void {
  if (sentenceState.value === 'loading') return;

  if (sentenceState.value === 'ready') {
    sentenceVisible.value = !sentenceVisible.value;
    return;
  }

  void translateSentence();
}

onMounted(() => {
  phoneQuery = window.matchMedia('(max-width: 767px)');
  isPhone.value = phoneQuery.matches;
  phoneQuery.addEventListener('change', onPhoneChange);
});

onBeforeUnmount(() => {
  phoneQuery?.removeEventListener('change', onPhoneChange);
  lookupId += 1;
});

// Смена главы — поповер закрываем: смещение и контекст относились к прошлой главе.
watch(chapterIndex, () => closeLookup(false));
</script>

<template>
  <div v-if="!book" class="w-full space-y-4">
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

        <div class="flex flex-wrap items-center gap-2">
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

    <!-- Подсказка: без неё неочевидно, что по слову можно тапнуть -->
    <p class="font-sans text-xs text-muted">
      Нажмите на слово или выделите фразу — покажу перевод и предложу сохранить его в словарь.
      У абзаца есть кнопка «Перевести абзац»: перевод появится под ним, повторное нажатие его скроет.
      Слово переводит словарь на устройстве (работает без сети), предложение и абзац — репетитор:
      фрагмент уходит на сервер, книга целиком — никогда.
    </p>

    <!-- `tabindex="-1"` — не для Tab, а чтобы можно было вернуть фокус на текст
         после закрытия поповера/шита (reka-ui возвращает фокус туда, где он был). -->
    <div ref="articleHost" tabindex="-1" class="focus:outline-none">
      <ReadingTextBody
        v-if="chapter"
        :html="chapter.html"
        :title="chapter.title"
        :prefs="prefs"
        @pick="onPick"
      />
    </div>

    <!--
      Поповер слова: на десктопе у самого слова (reference — снимок его рамки),
      на телефоне заменяется выдвижной панелью снизу (UDrawer), чтобы не
      перекрывать текст и не вылезать за экран.
    -->
    <UPopover
      v-if="!isPhone"
      :open="popoverOpen"
      :reference="anchor ?? undefined"
      :content="{ side: 'top', align: 'center', collisionPadding: 8 }"
      @update:open="(value) => (value ? (popoverOpen = true) : closeLookup())"
    >
      <template #content>
        <!--
          Высота поповера ограничена свободным местом окна: `reka-ui` кладёт его в
          `--reka-popper-available-height` (с учётом `collisionPadding`). Иначе
          длинная статья словаря уезжает за экран и кнопки с атрибуцией недоступны.
          Колонка `flex` нужна, чтобы прокручивалась только статья, а футер
          (`WordPopover`) оставался видимым.
        -->
        <div
          class="flex max-h-(--reka-popper-available-height) flex-col overflow-hidden p-3 font-sans"
        >
          <ReadingWordPopover
            v-if="picked"
            :word="picked.word"
            :phrase="picked.phrase"
            :headword="dictArticle?.headword ?? ''"
            :state="dictState"
            :html="dictArticle?.html ?? null"
            :error-message="dictError"
            :saved="savedLexeme"
            :adding="adding"
            :sentence="picked.sentence"
            :translation="sentenceText"
            :translation-loading="sentenceState === 'loading'"
            :translation-error="sentenceState === 'error' ? sentenceError : null"
            :translation-visible="sentenceVisible"
            @add="addToDictionary"
            @retry="retryLookup"
            @translate="toggleSentenceTranslation"
            @retry-translation="translateSentence"
          />
        </div>
      </template>
    </UPopover>

    <!--
      Шит на телефоне: заголовок, кнопка закрытия (как в `USlideover` оглавления)
      и тело, которое получает фокус при открытии. Кнопка закрытия — своим слотом,
      чтобы подпись была русской (`aria-label`), а не дефолтной «Close».

      Слоты шита переопределены стилевыми классами: `container` больше не
      прокручивается, а `body` становится колонкой с `min-h-0`. Иначе при
      длинной статье прокручивался бы весь шит вместе с кнопками и атрибуцией;
      теперь прокручивается только статья (см. `WordPopover`), а футер виден.
    -->
    <UDrawer
      v-model:open="drawerOpen"
      title="Перевод"
      :description="picked ? `«${picked.word}»` : undefined"
      :ui="{ container: 'overflow-hidden', body: 'flex min-h-0 flex-col overflow-hidden' }"
      @update:open="(value) => { if (!value) closeLookup(); }"
    >
      <template #close>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="lg"
          aria-label="Закрыть перевод"
          data-slot="close"
        />
      </template>

      <template #body>
        <div ref="drawerBody" tabindex="-1" class="flex min-h-0 flex-1 flex-col focus:outline-none">
          <ReadingWordPopover
            v-if="picked"
            class="font-sans"
            :word="picked.word"
            :phrase="picked.phrase"
            :headword="dictArticle?.headword ?? ''"
            :state="dictState"
            :html="dictArticle?.html ?? null"
            :error-message="dictError"
            :saved="savedLexeme"
            :adding="adding"
            :sentence="picked.sentence"
            :translation="sentenceText"
            :translation-loading="sentenceState === 'loading'"
            :translation-error="sentenceState === 'error' ? sentenceError : null"
            :translation-visible="sentenceVisible"
            @add="addToDictionary"
            @retry="retryLookup"
            @translate="toggleSentenceTranslation"
            @retry-translation="translateSentence"
          />
        </div>
      </template>
    </UDrawer>

    <!-- Атрибуция словаря видна и без поповера: лицензия CC BY-SA 4.0 -->
    <p class="font-sans text-xs text-muted">{{ DICT_ATTRIBUTION }}</p>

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
