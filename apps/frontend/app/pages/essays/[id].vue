<script setup lang="ts">
import { useActivityTime } from '~/composables/useActivityTime';
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { formatDateTime } from '~/utils/datetime';
import {
  ESSAY_DRAFT_SAVE_DEBOUNCE_MS,
  ESSAY_MIN_WORDS,
  ESSAY_POLL_INTERVAL_MS,
  ESSAY_POLL_MAX_ATTEMPTS,
  ESSAY_TEXT_MAX,
  countEssayWords,
  emptyEssayDetail,
  essaySubmitErrorText,
  essayWordsLabel,
  type EssayDetail,
} from '~/utils/essays';

/**
 * /essays/:id — сочинение: текст, отправка на разбор, разбор и слова из него.
 *
 * Сценарий и почему так:
 *  1. **Черновик правится сам.** Ввод сохраняется `PATCH`-ем с паузой
 *     (`ESSAY_DRAFT_SAVE_DEBOUNCE_MS`): закрытая вкладка или случайный переход не
 *     уносят текст, а сервер остаётся источником правды (счётчик слов и
 *     `updatedAt` приходят его же).
 *  2. **«Отправить на разбор».** Текст замораживается на сервере, задача
 *     дистилляции идёт фоном. Короткий текст (< 30 слов) сначала спрашивает
 *     подтверждение, а `400`/`409` показываются русским текстом с сервера
 *     (в нём цифры: «N слов из 30»).
 *  3. **Статус обновляется опросом** раз в `ESSAY_POLL_INTERVAL_MS`, пока не
 *     `reviewed`/`failed`. Опрос останавливается при уходе со страницы и после
 *     `ESSAY_POLL_MAX_ATTEMPTS` — «вечного спиннера» нет, вместо него честное
 *     «идёт дольше обычного» и кнопка «Проверить».
 *  4. **Разбор** — блок `EssaysReviewBlock`: ошибки «тема · было → надо», отзыв
 *     модели, при `failed` — причина по-русски и «Попробовать снова».
 *  5. **Слова из сочинения** — тот же диалог, что у занятия, с источником
 *     `POST /api/essays/:id/lexeme-candidates`; сохранение по одному
 *     `POST /api/lexemes`.
 *
 * Клавиатура (`DESIGN.md` §3): `Cmd/Ctrl+Enter` — отправить/разобрать снова (то
 * же видимое действие есть кнопкой), `Esc` — закрыть диалог (его закрывает
 * reka-ui: страница `escape` не объявляет, иначе `preventDefault` съел бы его у
 * слоя).
 */
definePageMeta({ middleware: ['auth', 'shell'] });

const { title: brandTitle } = useBranding();

const route = useRoute();
const router = useRouter();
const api = useApi();
const toast = useToast();

// Активное время на экране — для «Плана» (этап 8.1): минуты рядом с баллами
// сочинения. Вызов до первых `await` (композабл вешает `onMounted`).
useActivityTime('essays');

const essayId = Number(route.params.id);
if (!Number.isInteger(essayId) || essayId <= 0) {
  throw createError({ statusCode: 404, statusMessage: 'Сочинение не найдено' });
}

const { data, status, refresh, error: fetchError } = await useAsyncData<EssayDetail>(
  `essay:${essayId}`,
  () => api.request<EssayDetail>(`/essays/${essayId}`),
  { default: () => emptyEssayDetail(essayId) },
);

const essay = computed(() => data.value ?? emptyEssayDetail(essayId));
const topic = computed(() => essay.value.topic || 'Сочинение без темы');

useHead({ title: computed(() => `${topic.value} · Сочинения · ${brandTitle.value}`) });

/** Скелетон первой загрузки: дальше экран живёт данными, а не мигает. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

/**
 * Ошибка загрузки — только когда данных ещё не было.
 *
 * Опрос статуса (`refresh` раз в 4 с) может споткнуться о сеть: подменять
 * прочитанное сочинение алертом «не загрузилось» из-за одного неудачного шага
 * нельзя — следующий шаг всё равно попробует снова.
 */
const loadError = computed(() => {
  if (status.value !== 'error' || loaded.value) return null;
  return (fetchError.value as any)?.data?.message || 'Сочинение не загрузилось';
});

/* ───────────────────────── текст черновика ───────────────────────── */

/**
 * Текст в поле. Отдельно от `essay.value.text`, потому что поле меняется на
 * каждом символе, а ответ сервера — нет: счётчик слов считается здесь, а
 * сервер получает текст по паузе.
 */
const text = ref(essay.value.text);

/**
 * Сервер перечитали (отправка, опрос, автосохранение) — подставляем его текст,
 * только если поле не правили. Иначе «обновление из фона» затирало бы набранное.
 */
watch(
  () => essay.value.text,
  (value, previous) => {
    if (previous === undefined || text.value === previous) text.value = value;
  },
);

const words = computed(() => countEssayWords(text.value));
const isDraft = computed(() => essay.value.status === 'draft');
const textChanged = computed(() => text.value !== essay.value.text);

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';
const saveState = ref<SaveState>('idle');
const saveError = ref<string | null>(null);

let saveTimer: ReturnType<typeof setTimeout> | null = null;

const saveHint = computed(() => {
  if (saveState.value === 'error') return 'Черновик не сохранился';
  if (saveState.value === 'saving') return 'Сохраняем…';
  if (saveState.value === 'pending') return 'Есть несохранённые правки';
  if (saveState.value === 'saved') return 'Черновик сохранён';
  return 'Правки сохраняются сами';
});

/** Ввод: копим правки и через паузу отправляем `PATCH`. */
function onInput(): void {
  if (!isDraft.value) return;
  saveError.value = null;
  saveState.value = 'pending';
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void flushSave();
  }, ESSAY_DRAFT_SAVE_DEBOUNCE_MS);
}

/**
 * Отправить накопленный текст на сервер.
 *
 * Зовётся по паузе, перед уходом со страницы и перед отправкой на разбор:
 * последний абзац должен попасть в разбор, а не остаться в поле.
 */
async function flushSave(): Promise<boolean> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!isDraft.value) return true;

  const value = text.value;
  if (value === essay.value.text) {
    if (saveState.value === 'pending') saveState.value = 'saved';
    return true;
  }

  saveState.value = 'saving';
  try {
    const detail = await api.request<EssayDetail>(`/essays/${essayId}`, {
      method: 'PATCH',
      body: { text: value },
    });
    data.value = detail;
    saveState.value = 'saved';
    saveError.value = null;
    return true;
  } catch (e: any) {
    saveState.value = 'error';
    saveError.value =
      e?.data?.message || 'Черновик не сохранился — проверьте соединение и попробуйте ещё раз.';
    return false;
  }
}

onBeforeUnmount(() => {
  // Уходим со страницы с несохранённым текстом — досылаем, а не теряем.
  if (saveTimer) clearTimeout(saveTimer);
  if (isDraft.value && textChanged.value) void flushSave();
});

/* ───────────────────────── отправка на разбор ───────────────────────── */

const submitting = ref(false);
const submitError = ref<string | null>(null);
/** Подтверждение отправки короткого текста. */
const confirmShortOpen = ref(false);
/** Диалог «Слова из сочинения». */
const lexemeOpen = ref(false);

/**
 * Можно отправлять: черновик, неудавшийся разбор и уже разобранное сочинение
 * (последнее — кнопкой «Разобрать снова», `force: true`).
 */
const canSubmit = computed(
  () => (isDraft.value || essay.value.status === 'failed' || essay.value.status === 'reviewed') && !submitting.value,
);

/** Подсказка «мало слов» — та же цифра, что и у сервера. */
const wordsShort = computed(() => words.value < ESSAY_MIN_WORDS);
const wordsToGo = computed(() => Math.max(0, ESSAY_MIN_WORDS - words.value));

/** Кнопка отправки есть только у черновика: остальные случаи — в блоке разбора. */
const showSubmitRow = computed(() => isDraft.value);

function requestSubmit(): void {
  if (!canSubmit.value || !hasText.value) return;
  if (wordsShort.value) {
    confirmShortOpen.value = true;
    return;
  }
  void submitReview();
}

/**
 * `POST /api/essays/:id/submit`. `force` — только для уже разобранного:
 * сервер отвечает `409`, если текст уже разобран, и создаёт новую задачу по кнопке.
 */
async function submitReview(): Promise<void> {
  if (submitting.value) return;

  submitting.value = true;
  submitError.value = null;

  try {
    // Последний абзац должен попасть в разбор, а не остаться в поле.
    const saved = await flushSave();
    if (!saved) {
      submitError.value =
        'Черновик не сохранился на сервере, поэтому отправлять пока нечего. Проверьте соединение и повторите.';
      return;
    }

    const detail = await api.request<EssayDetail>(`/essays/${essayId}/submit`, {
      method: 'POST',
      body: essay.value.status === 'reviewed' ? { force: true } : {},
    });
    data.value = detail;
    toast.add({
      title: 'Отправлено на разбор',
      description: 'Разбор идёт фоном — можно вернуться позже, результат сохранится.',
      icon: 'i-lucide-send',
      color: 'success',
    });
  } catch (e: any) {
    submitError.value = essaySubmitErrorText(e?.data?.code, e?.data?.message);
  } finally {
    submitting.value = false;
  }
}

/* ───────────────────────── статус разбора: опрос ───────────────────────── */

let pollTimer: ReturnType<typeof setInterval> | null = null;
const pollAttempts = ref(0);
const pollStalled = ref(false);

function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

/**
 * Опрос `GET /api/essays/:id` раз в 4 секунды.
 *
 * Останавливается на `reviewed`/`failed` (дальше сервер ничего нового не скажет)
 * и по счётчику попыток: если задача висит, честнее показать «идёт дольше
 * обычного» с кнопкой «Проверить», чем крутить загрузку бесконечно.
 */
function startPolling(): void {
  stopPolling();
  pollAttempts.value = 0;
  pollStalled.value = false;

  pollTimer = setInterval(async () => {
    pollAttempts.value += 1;
    try {
      await refresh();
    } catch {
      // Сеть пропала — не сдаёмся, следующий шаг попробует снова.
    }

    if (essay.value.status !== 'submitted') {
      stopPolling();
      return;
    }
    if (pollAttempts.value >= ESSAY_POLL_MAX_ATTEMPTS) {
      stopPolling();
      pollStalled.value = true;
    }
  }, ESSAY_POLL_INTERVAL_MS);
}

watch(
  () => essay.value.status,
  (value) => {
    // На сервере опрос не нужен и невозможен: `setInterval` в SSR запрещён
    // (Nuxt ругается на глобальные таймеры). Первый рендер и так показывает
    // актуальный статус, а опрос стартует после гидрации.
    if (!import.meta.client) return;
    if (value === 'submitted') {
      if (!pollTimer) startPolling();
      return;
    }
    stopPolling();
  },
  { immediate: true },
);

// Уход со страницы (навигация, закрытие вкладки) останавливает опрос.
onBeforeUnmount(stopPolling);

/** «Проверить» — ручной шаг, когда опрос остановился по счётчику. */
async function checkNow(): Promise<void> {
  pollStalled.value = false;
  try {
    await refresh();
  } catch {
    /* показали «нет соединения» самим экраном */
  }
  if (essay.value.status === 'submitted') startPolling();
}

/* ───────────────────────── слова из сочинения ───────────────────────── */

/** Кнопка «Слова из сочинения» активна только когда есть текст: из пустого нечего брать. */
const hasText = computed(() => text.value.trim().length > 0);

/* ───────────────────────── удаление ───────────────────────── */

const deleteOpen = ref(false);
const deleting = ref(false);
const deleteError = ref<string | null>(null);

async function confirmDelete(): Promise<void> {
  if (deleting.value) return;

  deleting.value = true;
  deleteError.value = null;

  try {
    await api.request(`/essays/${essayId}`, { method: 'DELETE' });
    deleteOpen.value = false;
    toast.add({
      title: 'Сочинение удалено',
      description: 'Вместе с ним ушли его разбор и слова, взятые из текста',
      icon: 'i-lucide-trash-2',
      color: 'success',
    });
    await router.push('/essays');
  } catch (e: any) {
    deleteError.value =
      e?.data?.message || 'Удалить не удалось — проверьте соединение и попробуйте ещё раз.';
  } finally {
    deleting.value = false;
  }
}

/* ───────────────────────── клавиатура ───────────────────────── */

/** Любой открытый диалог забирает `Esc` себе — шорткаты страницы молчат. */
const dialogOpen = computed(() => confirmShortOpen.value || lexemeOpen.value || deleteOpen.value);

type PageShortcuts = Record<
  string,
  { usingInput?: boolean | string; handler: () => void }
>;

/**
 * `Cmd/Ctrl+Enter` — отправить на разбор (и «Разобрать снова» у разобранного).
 *
 * `usingInput: true` — сочетание работает из поля текста, где оно и нужно.
 * Объявлено только когда есть что отправлять: иначе страница перехватывала бы
 * сочетание зря (и мешала бы другим экранам).
 */
const pageShortcuts = computed<PageShortcuts>(() => {
  const shortcuts: PageShortcuts = {};
  if (dialogOpen.value || submitting.value || !canSubmit.value) return shortcuts;
  shortcuts.meta_enter = { usingInput: true, handler: () => requestSubmit() };
  return shortcuts;
});

defineShortcuts(pageShortcuts);
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Шапка: назад, тема, подсказка репетитора. Заголовок видимый: это имя
         сущности, а не раздела (`pages_single_title`), рядом с ним строка фактов. -->
    <header class="space-y-2">
      <div class="flex items-start gap-2">
        <UButton
          to="/essays"
          color="neutral"
          variant="ghost"
          size="lg"
          icon="i-lucide-arrow-left"
          aria-label="К списку сочинений"
        />

        <div class="min-w-0 flex-1">
          <h1 class="text-lg font-semibold tracking-tight text-highlighted sm:text-xl">
            {{ topic }}
          </h1>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <EssaysStatusBadge :status="essay.status" />
            <span v-if="essay.createdAt">{{ formatDateTime(essay.createdAt) }}</span>
            <span>{{ essayWordsLabel(words) }}</span>
            <span v-if="essay.targetWords">Репетитор просил {{ essay.targetWords }} слов</span>
          </div>
        </div>
      </div>

      <p v-if="essay.hint" class="text-sm break-words text-muted">
        {{ essay.hint }}
      </p>
    </header>

    <!-- Загрузка: скелетон той же формы, что и поле с разбором -->
    <div v-if="!loaded && !loadError" class="space-y-2" aria-hidden="true">
      <USkeleton class="h-64 rounded-xl" />
      <USkeleton class="h-24 rounded-[var(--radius-row)]" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Сочинение не открылось"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
        { label: 'К списку', color: 'neutral', variant: 'ghost', size: 'lg', to: '/essays' },
      ]"
    />

    <template v-else>
      <!-- Текст: поле на всю ширину, счётчик слов и состояние автосохранения -->
      <section class="space-y-2" aria-labelledby="essay-text-title">
        <h2 id="essay-text-title" class="text-base font-medium text-highlighted">Текст</h2>

        <UTextarea
          v-model="text"
          :rows="12"
          :maxrows="28"
          autoresize
          size="lg"
          class="w-full"
          :maxlength="ESSAY_TEXT_MAX"
          :readonly="!isDraft"
          :placeholder="
            isDraft
              ? 'Пишите по-английски. Текст сохраняется сам — можно вернуться к нему позже.'
              : 'Текст отправлен на разбор и больше не меняется.'
          "
          aria-label="Текст сочинения"
          @update:model-value="onInput"
        />

        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted">
          <p>
            {{ essayWordsLabel(words) }}
            <template v-if="isDraft && wordsShort && hasText">
              — до разбора нужно ещё {{ wordsToGo }}
            </template>
            <template v-else-if="isDraft && wordsShort">— минимум {{ ESSAY_MIN_WORDS }} слов</template>
          </p>

          <p v-if="isDraft" :class="saveState === 'error' ? 'text-error' : ''">
            {{ saveHint }}
          </p>
          <p v-else>Текст заморожен после отправки — правка закрыта</p>
        </div>

        <UAlert
          v-if="saveError"
          color="error"
          variant="soft"
          icon="i-lucide-circle-alert"
          title="Черновик не сохранился"
          :description="saveError"
          role="alert"
        />
      </section>

      <!-- Отправка: главное действие экрана, ровно одно -->
      <section v-if="showSubmitRow" class="flex flex-wrap items-center gap-2">
        <UButton
          size="lg"
          icon="i-lucide-send"
          :loading="submitting"
          :disabled="!hasText"
          @click="requestSubmit"
        >
          Отправить на разбор
        </UButton>
        <span class="text-xs text-muted">⌘/Ctrl + Enter</span>
      </section>

      <UAlert
        v-else-if="essay.status === 'submitted'"
        color="info"
        variant="soft"
        icon="i-lucide-loader"
        title="Разбор идёт"
        description="Обычно это занимает до минуты. Страницу можно закрыть — разбор продолжится на сервере."
        role="status"
      />

      <UAlert
        v-if="pollStalled && essay.status === 'submitted'"
        color="warning"
        variant="soft"
        icon="i-lucide-clock"
        title="Разбор идёт дольше обычного"
        description="Мы перестали обновлять статус автоматически, чтобы не дёргать сервер. Проверьте ещё раз через минуту."
        role="alert"
        :actions="[
          { label: 'Проверить', color: 'neutral', variant: 'outline', size: 'lg', onClick: checkNow },
        ]"
      />

      <UAlert
        v-if="submitError"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        title="Отправить не получилось"
        :description="submitError"
        role="alert"
        :actions="[
          { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: requestSubmit },
        ]"
      />

      <!-- Действия с готовым текстом: слова и (у разобранного) повторный разбор -->
      <section class="flex flex-wrap items-center gap-2">
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-book-plus"
          :disabled="!hasText"
          @click="lexemeOpen = true"
        >
          Слова из сочинения
        </UButton>
        <UButton
          color="neutral"
          variant="ghost"
          size="lg"
          icon="i-lucide-trash-2"
          @click="deleteOpen = true"
        >
          Удалить
        </UButton>
      </section>

      <!-- Разбор: у черновика его ещё нет -->
      <EssaysReviewBlock
        v-if="essay.status !== 'draft'"
        :status="essay.status"
        :errors="essay.errors"
        :feedback="essay.feedback"
        :failure="essay.failure"
        :can-retry="essay.canRetry"
        :retrying="submitting"
        @retry="submitReview"
      />
    </template>

    <EssaysLexemeDialog v-model:open="lexemeOpen" :essay-id="essayId" />

    <!-- Подтверждение отправки короткого текста: цифры, а не запрет -->
    <UModal
      v-model:open="confirmShortOpen"
      title="Текст коротковат"
      :description="`${essayWordsLabel(words)} — для разбора нужно минимум ${ESSAY_MIN_WORDS}.`"
      :close="{ size: 'lg' }"
    >
      <template #body>
        <p class="text-sm text-muted">
          На коротком тексте разбор мало что покажет: ошибок не видно, а темы в прогрессе
          считаются по словам. Лучше дописать ещё {{ wordsToGo }} — или отправить как есть,
          если хочется проверить сейчас.
        </p>
      </template>
      <template #footer>
        <div class="flex w-full flex-wrap items-center justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            size="lg"
            label="Дописать"
            @click="confirmShortOpen = false"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="lg"
            label="Отправить всё равно"
            :disabled="!hasText"
            @click="
              confirmShortOpen = false;
              submitReview();
            "
          />
        </div>
      </template>
    </UModal>

    <!-- Удаление: модальный диалог, а не браузерный confirm() -->
    <UModal
      v-model:open="deleteOpen"
      title="Удалить сочинение?"
      description="Уйдут текст, разбор и записи об ошибках из журнала."
      :close="{ size: 'lg' }"
    >
      <template #body>
        <div class="space-y-3">
          <p class="text-sm text-muted">
            Сочинение удаляется целиком: перечитать его или разобрать снова будет нельзя.
            Слова, уже добавленные в словарь, останутся — они живут отдельно.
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
