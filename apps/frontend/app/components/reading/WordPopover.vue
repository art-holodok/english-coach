<script setup lang="ts">
import { DICT_ATTRIBUTION, dictHtmlToText, sanitizeDictHtml } from '~/utils/stardict';
import type { Lexeme } from '~/utils/lexemes';
import type { WordLookupState } from '~/utils/lookup';

/**
 * Содержимое поповера «слово в контексте».
 *
 * Компонент презентационный: состояние (загрузка словаря, «не найдено», ошибка)
 * приходит пропсами, действия уходят эмитами. Так один и тот же вид используют и
 * читалка (в `UPopover` на десктопе и `UDrawer` на телефоне), и витрина `/design`.
 *
 * Что важно по `DESIGN.md`:
 *   - статья словаря вставляется через `v-html` только после санитайза
 *     (белый список `div, span, b, i, em, strong, br`) — данные внешние;
 *   - источник словаря подписан всегда (лицензия CC BY-SA 4.0 требует атрибуции).
 *
 * Два перевода, два источника (задача `reader_sentence_paragraph_translation`):
 *   - **слово** переводит локальный словарь StarDict — офлайн, мгновенно, без сети;
 *   - **предложение** переводит модель через сервер (`POST /api/translate`) — только
 *     по действию владельца, с кнопкой «Скрыть» и понятной ошибкой с «Повторить».
 *     Ниже слова видно оригинал и перевод под ним: без оригинала непонятно, что
 *     именно ушло на перевод (абзац переводится своей кнопкой в тексте).
 *     Сам компонент ничего не запрашивает: состояние перевода приходит пропсами,
 *     действие уходит эмитом `translate` — так его же использует витрина `/design`.
 *
 * Слово уже в словаре — свой перевод идёт первым, а полная статья словаря не
 * дублирует его: она свёрнута под кнопкой «Показать статью». Иначе поповер
 * показывает один и тот же текст дважды, а на телефоне шит вырастает на весь
 * экран и перекрывает слово, из которого его открыли.
 *
 * Сохранённый перевод — обычный текст (в `lexemes.translation` он хранится без
 * HTML), а не статья: он ограничен тремя строками с кнопкой «Показать
 * полностью». Так состояние «В словаре ✓» занимает предсказуемую часть экрана
 * и на 390, и на 1440 — высота больше не зависит от длины статьи в словаре.
 */
const props = withDefaults(
  defineProps<{
    /** Что искали: слово или выделенная фраза. */
    word: string;
    /** Headword из словаря (для `wielded` — `wield`); может не быть. */
    headword?: string;
    state: WordLookupState;
    /** Сырой HTML статьи словаря (будет санитизирован здесь). */
    html?: string | null;
    /** Человеческий текст ошибки (когда `state === 'error'`). */
    errorMessage?: string | null;
    /** Слово уже в словаре — показываем сохранённый перевод и статус. */
    saved?: Lexeme | null;
    /** Идёт сохранение (кнопка в состоянии загрузки). */
    adding?: boolean;
    /** Фраза, а не одно слово (меняет подписи). */
    phrase?: boolean;
    /** Предложение вокруг выделения — оригинал для перевода (может не быть). */
    sentence?: string;
    /** Перевод предложения (готовый текст) — показывается под оригиналом. */
    translation?: string | null;
    /** Идёт перевод предложения (скелетон вместо перевода). */
    translationLoading?: boolean;
    /** Ошибка перевода по-русски (готовая, с «Повторить»). */
    translationError?: string | null;
    /** Перевод показан (кнопка-переключатель «Перевести предложение» / «Скрыть»). */
    translationVisible?: boolean;
  }>(),
  {
    headword: '',
    html: null,
    errorMessage: null,
    saved: null,
    adding: false,
    phrase: false,
    sentence: '',
    translation: null,
    translationLoading: false,
    translationError: null,
    translationVisible: false,
  },
);

const emit = defineEmits<{
  /** Добавить слово в словарь (`POST /api/lexemes`). */
  add: [];
  /** Повторить загрузку словаря после ошибки. */
  retry: [];
  /** Перевести предложение / скрыть уже показанный перевод. */
  translate: [];
  /** Повторить перевод предложения после ошибки шлюза. */
  retryTranslation: [];
}>();

/** HTML статьи после санитайза: только разрешённые теги, без атрибутов. */
const safeHtml = computed(() => (props.html ? sanitizeDictHtml(props.html) : ''));

/** Сохранённый перевод — текстом: HTML из старых записей снимается на всякий случай. */
const savedText = computed(() => dictHtmlToText(props.saved?.translation ?? ''));

const title = computed(() => props.headword || props.word);

const loading = computed(() => props.state === 'loading');
const isSaved = computed(() => Boolean(props.saved));

/** Есть ли что показать из сохранённого — тогда статья словаря необязательна. */
const hasSavedTranslation = computed(() => Boolean(savedText.value));

/**
 * Свёрнутый/развёрнутый сохранённый перевод.
 *
 * `savedClamped` — влезает ли перевод в три строки; считаем по фактической
 * вёрстке (`scrollHeight` против `clientHeight`), а не по длине текста: ширина
 * поповера и шита разная, поэтому «много символов» — не то же самое, что
 * «не влезло». Пока не измерили (SSR, до монтирования), кнопки «Показать
 * полностью» нет — лишний орган управления хуже, чем его отсутствие.
 */
const savedBody = ref<HTMLElement | null>(null);
const savedExpanded = ref(false);
const savedClamped = ref(false);

/** Кнопка «Показать полностью» — только если текст реально не влез (или уже раскрыт). */
const savedToggleVisible = computed(
  () => hasSavedTranslation.value && (savedClamped.value || savedExpanded.value),
);

function toggleSaved(): void {
  savedExpanded.value = !savedExpanded.value;
  // Раскрытый текст не обрезан — обрезку пересчитываем только при сворачивании.
  if (!savedExpanded.value) void measureSaved();
}

async function measureSaved(): Promise<void> {
  if (!import.meta.client || savedExpanded.value) return;
  await nextTick();

  const element = savedBody.value;
  savedClamped.value = element ? element.scrollHeight - element.clientHeight > 1 : false;
}

/** Ширина меняется (поповер ↔ шит, поворот экрана) — перезмеряем обрезку. */
let savedObserver: ResizeObserver | null = null;

watch(savedBody, (element) => {
  savedObserver?.disconnect();
  savedObserver = null;
  if (!element || !import.meta.client) return;

  savedObserver = new ResizeObserver(() => void measureSaved());
  savedObserver.observe(element);
});

onBeforeUnmount(() => {
  savedObserver?.disconnect();
  savedObserver = null;
});

/** Статья словаря загружена и её есть что показать. */
const canShowArticle = computed(() => props.state === 'found' && Boolean(safeHtml.value));

/**
 * Статья свёрнута, если сохранённый перевод уже показан: дублировать его
 * целиком незачем, но и терять доступ к статье нельзя — она раскрывается
 * кнопкой. Пока перевода в словаре нет, статья показывается сразу.
 */
const articleOpen = ref(false);
const articleCollapsed = computed(
  () => isSaved.value && hasSavedTranslation.value && !articleOpen.value,
);
const articleVisible = computed(() => canShowArticle.value && !articleCollapsed.value);

/** Кнопка-раскрывашка нужна только там, где статья реально дублирует перевод. */
const articleToggleVisible = computed(
  () => canShowArticle.value && isSaved.value && hasSavedTranslation.value,
);

/** Скелетон — только когда показать пока нечего (сохранённый перевод виден сразу). */
const skeletonVisible = computed(() => loading.value && !hasSavedTranslation.value);

/** «Слова нет» и «словарь недоступен» — только если это мешает получить перевод. */
const dictMessagesVisible = computed(() => !hasSavedTranslation.value);

/** Кнопка перевода предложения вообще нужна: предложение известно и перевод не в ошибке. */
const canTranslateSentence = computed(() => Boolean(props.sentence.trim()));

/** Оригинал под переводом: показываем только вместе с действием/результатом. */
const sentenceBlockVisible = computed(
  () =>
    canTranslateSentence.value &&
    (props.translationLoading || props.translationVisible || Boolean(props.translationError)),
);

/** Кнопка в подвале: «Скрыть» только когда перевод реально показан. */
const translationShown = computed(
  () => props.translationVisible && !props.translationLoading && !props.translationError,
);

/** Другое слово — статья и сохранённый перевод снова свёрнуты: это состояние конкретного слова. */
watch(
  () => props.word,
  () => {
    articleOpen.value = false;
    savedExpanded.value = false;
    void measureSaved();
  },
);

/** Перевод пришёл/сменился — ставим обрезку по фактической вёрстке. */
watch(savedText, () => {
  savedExpanded.value = false;
  void measureSaved();
});

onMounted(() => void measureSaved());
</script>

<template>
  <!--
    Колонка из трёх частей: заголовок и футер не прокручиваются, статья словаря —
    прокручивается. Высоту даёт родитель: в поповере это
    `max-h-(--reka-popper-available-height)`, в шите — его собственный
    `max-h-[96%]` с непрокручиваемым контейнером. Поэтому длинная статья больше
    не выдавливает кнопки и атрибуцию за экран.
  -->
  <div class="flex min-h-0 w-full flex-1 flex-col gap-3 text-left sm:w-80">
    <!-- Слово: headword, а не исходная словоформа — видно, что нашлось в словаре -->
    <div class="shrink-0 space-y-1">
      <p class="text-base font-medium text-highlighted">
        {{ title }}
      </p>
      <p v-if="headword && headword.toLowerCase() !== word.toLowerCase()" class="text-sm text-muted">
        {{ phrase ? 'фраза' : 'слово' }} «{{ word }}» → {{ headword }}
      </p>
    </div>

    <!--
      Прокручивается только содержимое перевода: футер остаётся на месте.

      `tabindex="0"` + `role="region"` — требование axe
      `scrollable-region-focusable`: прокручиваемую область без фокуса нельзя
      прочитать с клавиатуры (Tab её пропускает, стрелками не долистать). Регион
      внутри поповера/шита, поэтому Tab ведёт в него по общему порядку, а фокусная
      рамка на токенах (`DESIGN.md` §3) показывает, где он.
    -->
    <div
      class="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-md focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none focus-visible:ring-inset"
      tabindex="0"
      role="region"
      aria-label="Перевод и статья словаря"
    >
      <!--
        Перевод предложения: под оригиналом, в той же прокручиваемой области.
        Оригинал — то предложение книги, из которого открыли поповер: без него
        непонятно, что именно ушло модели.
      -->
      <div v-if="sentenceBlockVisible" class="surface-row space-y-2 p-3">
        <p class="text-xs uppercase tracking-wider text-muted">Предложение</p>
        <p class="text-sm text-muted">{{ sentence }}</p>

        <template v-if="translationLoading">
          <div class="space-y-2" aria-live="polite">
            <USkeleton class="h-4 w-full" />
            <USkeleton class="h-4 w-2/3" />
            <p class="text-sm text-muted">Перевожу…</p>
          </div>
        </template>

        <UAlert
          v-else-if="translationError"
          color="error"
          variant="soft"
          icon="i-lucide-circle-alert"
          :title="translationError"
        >
          <template #actions>
            <!-- Нейтральная кнопка: `error`-тон на мягком `error`-фоне не добирает AA -->
            <UButton
              color="neutral"
              variant="outline"
              size="lg"
              icon="i-lucide-refresh-cw"
              @click="emit('retryTranslation')"
            >
              Повторить
            </UButton>
          </template>
        </UAlert>

        <p v-else-if="translationVisible && translation" class="text-sm text-default" aria-live="polite">
          {{ translation }}
        </p>
      </div>

      <!-- Уже сохранённое слово: свой перевод и статус идут первыми -->
      <div
        v-if="isSaved"
        class="space-y-1 rounded-lg border border-success/30 bg-success/10 p-3"
      >
        <div class="flex items-center gap-2 text-sm font-medium text-success">
          <UIcon name="i-lucide-circle-check" class="size-4" aria-hidden="true" />
          В словаре
        </div>
        <div v-if="savedText" class="space-y-1">
          <p
            ref="savedBody"
            class="text-sm text-default"
            :class="!savedExpanded && 'line-clamp-3'"
          >
            {{ savedText }}
          </p>
          <!--
            Размер — ролью (`lg`), а не подпоркой: кликабельная зона на телефоне
            должна быть не меньше 36×36 (`DESIGN.md` §5), у `sm` она 28 px.
            Боковой отступ кнопки теперь из роли (lg = 16 px), поэтому
            отрицательный `-ml-2` убран: при `lg` он давал подписи сдвиг на 8 px
            относительно перевода. Кнопка стоит по левому краю текста — без
            отрицательных отступов (`DESIGN.md` §9) и без выхода за панель.
          -->
          <UButton
            v-if="savedToggleVisible"
            color="neutral"
            variant="ghost"
            size="lg"
            :icon="savedExpanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
            :aria-expanded="savedExpanded"
            @click="toggleSaved"
          >
            {{ savedExpanded ? 'Свернуть' : 'Показать полностью' }}
          </UButton>
        </div>
        <p v-else class="text-sm text-muted">Перевод не сохранялся — слово добавлено без него.</p>
        <p v-if="saved?.context" class="text-sm text-muted">Контекст: {{ saved.context }}</p>
      </div>

      <!-- Скелетон той же формы, что и статья -->
      <div v-if="skeletonVisible" class="space-y-2" aria-live="polite">
        <USkeleton class="h-4 w-24" />
        <USkeleton class="h-4 w-full" />
        <USkeleton class="h-4 w-3/4" />
        <p class="text-sm text-muted">Загружаю словарь…</p>
      </div>

      <template v-else>
        <!-- Полная статья словаря: свёрнута, когда сохранённый перевод уже показан -->
        <UButton
          v-if="articleToggleVisible"
          block
          color="neutral"
          variant="ghost"
          size="lg"
          :icon="articleOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          :aria-expanded="articleOpen"
          @click="articleOpen = !articleOpen"
        >
          {{ articleOpen ? 'Скрыть статью' : 'Показать статью' }}
        </UButton>

        <!-- Статья: часть речи + русский перевод (HTML санитизирован) -->
        <div v-if="articleVisible" class="dict-article text-sm text-default" v-html="safeHtml" />

        <p v-else-if="state === 'notfound' && dictMessagesVisible" class="text-sm text-muted">
          <template v-if="phrase">Такой фразы в словаре нет.</template>
          <template v-else>Слова «{{ word }}» в словаре нет.</template>
          Сохранить в словарь всё равно можно — перевод добавите позже.
        </p>

        <UAlert
          v-else-if="state === 'error' && dictMessagesVisible"
          color="error"
          variant="soft"
          icon="i-lucide-circle-alert"
          :title="errorMessage || 'Словарь недоступен'"
          description="Проверьте соединение и попробуйте ещё раз."
        >
          <template #actions>
            <!-- Нейтральная кнопка: `error`-тон на мягком `error`-фоне не добирает AA -->
            <UButton color="neutral" variant="outline" size="lg" @click="emit('retry')">
              Повторить
            </UButton>
          </template>
        </UAlert>
      </template>
    </div>

    <!-- Футер: действия и атрибуция видны всегда, без прокрутки -->
    <div class="shrink-0 space-y-3">
      <div v-if="!skeletonVisible" class="flex flex-wrap items-center gap-2">
        <UButton
          v-if="isSaved"
          icon="i-lucide-check"
          color="success"
          variant="soft"
          size="lg"
          disabled
        >
          В словаре ✓
        </UButton>
        <UButton
          v-else
          icon="i-lucide-book-plus"
          size="lg"
          :loading="adding"
          @click="emit('add')"
        >
          В словарь
        </UButton>

        <!--
          Перевод предложения. Абзац переводится своей кнопкой у абзаца в тексте:
          в поповере живёт слово, а не абзац.
        -->
        <UButton
          v-if="canTranslateSentence"
          color="neutral"
          variant="outline"
          size="lg"
          :icon="translationShown ? 'i-lucide-eye-off' : 'i-lucide-languages'"
          :loading="translationLoading"
          :aria-pressed="translationShown"
          @click="emit('translate')"
        >
          {{ translationShown ? 'Скрыть' : 'Перевести предложение' }}
        </UButton>
      </div>

      <p v-if="!skeletonVisible" class="text-sm text-muted">
        Слово переводит словарь на устройстве — он работает без сети. Предложение переводит
        репетитор: фрагмент уходит на сервер, книга целиком — никогда.
      </p>

      <!-- Атрибуция: внешние данные, лицензия CC BY-SA 4.0 требует видимой подписи -->
      <p class="border-t border-default pt-2 text-sm text-muted">
        {{ DICT_ATTRIBUTION }}
      </p>
    </div>
  </div>
</template>

<style scoped>
/* Статья словаря приходит из внешнего файла без классов: оформляем теги один
   раз здесь, а не в каждом месте вставки. Только токены — светлая и тёмная темы. */
.dict-article :deep(div) {
  /* 8px — шаг шкалы отступов (`DESIGN.md` §4), а не 0.35em на глаз */
  margin-bottom: 0.5rem;
}

.dict-article :deep(div:last-child) {
  margin-bottom: 0;
}

.dict-article :deep(.dict-article div),
.dict-article :deep(span) {
  color: inherit;
}

.dict-article :deep(b),
.dict-article :deep(strong) {
  font-weight: 500;
  color: var(--ui-text-highlighted);
}

.dict-article :deep(i),
.dict-article :deep(em) {
  font-style: italic;
}

.dict-article :deep(br) {
  display: block;
  content: '';
}
</style>
