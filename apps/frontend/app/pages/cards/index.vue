<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { useCardsMode } from '~/composables/useCardsMode';
import { formatDateTime } from '~/utils/datetime';
import {
  REVIEW_RATINGS,
  backLabel,
  cardBack,
  cardFront,
  choicePrompt,
  correctChoice,
  frontLabel,
  hasChoices,
  type CardsQueue,
  type QueueCard,
  type ReviewMode,
  type ReviewRating,
  type ReviewResponse,
} from '~/utils/cards';

/**
 * /cards — экран повторения.
 *
 * Что здесь происходит: одна карточка за раз. В режиме самооценки — «Показать
 * ответ», затем четыре кнопки с интервалами FSRS. В режиме выбора — четыре
 * варианта перевода. Оценку применяет сервер (`POST /api/reviews`), интервалы и
 * счётчики дня тоже приходят с сервера: клиент ничего не считает про FSRS и не
 * форматирует даты (иначе SSR/браузер разойдутся, `DESIGN.md` §8).
 *
 * Состояние экрана — из одного `useAsyncData` (без копий в `ref` + `watch`):
 * `answeredIds` хранит только «что оценено в этой сессии», поэтому карточка
 * исчезает из очереди сразу (оптимистичный переход), а при ошибке сети её id
 * убирается из списка и она возвращается. Очередь перезапрашивается после
 * каждого ответа — счётчики дня приходят свежими с сервера.
 *
 * Клавиатура (`DESIGN.md` §3 — через `defineShortcuts`): `Space`/`Enter` —
 * показать ответ / далее, `1–4` — оценка в самооценке и выбор варианта в режиме
 * выбора, `Esc` — закрыть настройки. `layoutIndependent` — чтобы работало и на
 * русской раскладке (сравнение по физической клавише).
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Заголовок вкладки: «Раздел · бренд». Бренд не хардкодим — в проде он
 * настраивается (`BRAND_TITLE`) и приходит из `useBranding()`.
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Карточки · ${brandTitle.value}`) });

const api = useApi();
const { mode, withChoice } = useCardsMode();

const { data, status, refresh, error: fetchError } = await useAsyncData<CardsQueue>(
  'cards-queue',
  () => api.request<CardsQueue>('/cards/queue'),
  {
    default: (): CardsQueue => ({
      due: 0,
      newTotal: 0,
      newRemaining: 0,
      done: 0,
      newPerDay: 10,
      nextDueAt: null,
      cards: [],
    }),
  },
);

/* ───────────────────────── данные экрана ───────────────────────── */

/** Оценённые в этой сессии карточки: они сразу уходят из очереди. */
const answeredIds = ref<number[]>([]);

const cards = computed(() => data.value?.cards ?? []);
const queue = computed(() => cards.value.filter((card) => !answeredIds.value.includes(card.id)));
const current = computed<QueueCard | null>(() => queue.value[0] ?? null);

const counters = computed(() => ({
  due: data.value?.due ?? 0,
  newTotal: data.value?.newTotal ?? 0,
  newRemaining: data.value?.newRemaining ?? 0,
  done: data.value?.done ?? 0,
  newPerDay: data.value?.newPerDay ?? 10,
}));

/** Сколько всего карточек на сегодня и какой процент пройден. */
const dayTotal = computed(() => counters.value.done + counters.value.due + counters.value.newRemaining);
const dayProgress = computed(() =>
  dayTotal.value > 0 ? Math.round((counters.value.done / dayTotal.value) * 100) : 0,
);

const nextDueLabel = computed(() =>
  data.value?.nextDueAt ? formatDateTime(data.value.nextDueAt) : null,
);

/** Скелетон — только на первой загрузке (фоновое обновление очередь не мигает). */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить карточки';
});

/* ───────────────────────── локальное состояние ответа ───────────────────────── */

/** Показан ли ответ (режим самооценки). */
const revealed = ref(false);
/** Выбранный вариант и оценка в режиме выбора (пока показываем разбор). */
const choiceState = ref<{ chosen: string; rating: ReviewRating } | null>(null);
/** Идёт запрос оценки. */
const sending = ref(false);
/**
 * Неудачная запись оценки: одна карточка за раз, поэтому и запись одна. Живёт
 * до тех пор, пока та же карточка стоит в очереди: «Повторить» отправляет её же
 * оценку, а возврат карточки на место (после оптимистичного перехода) ошибку не
 * сбрасывает — иначе алерт не успевает появиться (`cards_srs_review`).
 */
interface ReviewFailure {
  cardId: number;
  rating: ReviewRating;
  mode: ReviewMode;
  message: string;
  /** Была ли открыта сторона ответа — карточку возвращаем в том же виде. */
  revealed: boolean;
}

const failure = ref<ReviewFailure | null>(null);
/** Текст ошибки записи для алерта (сеть/сервер) — с кнопкой «Повторить». */
const reviewError = computed(() => failure.value?.message ?? null);
/** Панель настроек. */
const settingsOpen = ref(false);

/** Режим выбора применим к текущей карточке: нужны 4 варианта с сервера. */
const choiceMode = computed(() => mode.value === 'choice' && hasChoices(current.value));

/** Вопрос режима выбора — всегда слово (варианты — переводы). */
const prompt = computed(() => (current.value ? choicePrompt(current.value) : ''));

/**
 * Сменилась карточка — начинаем с «лица». Исключение — та же карточка вернулась
 * после ошибки записи (`rollback`): тогда восстанавливаем открытый ответ и
 * оставляем ошибку с «Повторить» на месте.
 */
watch(
  () => current.value?.id,
  (id) => {
    const failed = failure.value;
    if (failed) {
      if (failed.cardId === id) {
        revealed.value = failed.revealed;
        choiceState.value = null;
        return;
      }
      // Очередь на миг опустела (последняя карточка ушла из неё оптимистично):
      // ошибку держим — `rollback` вернёт карточку на место на том же тике.
      if (id === undefined) return;
      // Карточка с ошибкой ушла из очереди — ошибка больше не актуальна.
      failure.value = null;
    }
    revealed.value = false;
    choiceState.value = null;
  },
);

/**
 * Переключили режим посреди карточки. Если ответ в режиме выбора уже записан,
 * уходим к следующей карточке: иначе то же слово можно было бы оценить второй
 * раз подряд (в режиме самооценки). Незаписанный ответ (ошибка сети) не трогаем:
 * у него есть «Повторить», и переключение режима не должно его выбрасывать.
 */
watch(mode, () => {
  if (reviewError.value) return;
  revealed.value = false;
  if (choiceState.value && current.value) void nextCard();
});

/* ───────────────────────── действия ───────────────────────── */

/** Карточка отвечена: убираем из очереди. */
function advance(id: number): void {
  answeredIds.value = [...answeredIds.value, id];
  revealed.value = false;
  choiceState.value = null;
  failure.value = null;
}

/** Ошибка записи: карточка возвращается в очередь (ошибку ставит вызывающий). */
function rollback(id: number): void {
  answeredIds.value = answeredIds.value.filter((value) => value !== id);
}

/** `POST /api/reviews`: `null` — оценка записана, иначе текст для алерта. */
async function sendReview(
  card: QueueCard,
  rating: ReviewRating,
  reviewMode: ReviewMode,
): Promise<string | null> {
  sending.value = true;
  try {
    await api.request<ReviewResponse>('/reviews', {
      method: 'POST',
      body: { cardId: card.id, rating, mode: reviewMode },
    });
    return null;
  } catch (e: any) {
    return e?.data?.message || 'Ответ не сохранился — проверьте соединение';
  } finally {
    sending.value = false;
  }
}

/** Самооценка: сразу показываем следующую карточку, ответ дописываем следом. */
async function rateSelf(rating: ReviewRating): Promise<void> {
  const card = current.value;
  if (!card || sending.value) return;

  const wasRevealed = revealed.value;
  advance(card.id);
  const message = await sendReview(card, rating, 'self');
  if (message) {
    // Ошибка: карточка возвращается на место, ответ и «Повторить» — вместе с ней.
    failure.value = { cardId: card.id, rating, mode: 'self', message, revealed: wasRevealed };
    rollback(card.id);
    return;
  }
  await refresh();
}

/** Выбор варианта: показываем разбор, карточку меняем по «Далее». */
async function chooseOption(choice: string): Promise<void> {
  const card = current.value;
  if (!card || !choiceMode.value || choiceState.value || sending.value) return;

  const rating: ReviewRating = choice.trim() === correctChoice(card) ? 'good' : 'again';
  choiceState.value = { chosen: choice, rating };

  const message = await sendReview(card, rating, 'choice');
  if (message) {
    // Карточка остаётся на экране, разбор не теряется — можно повторить отправку.
    failure.value = { cardId: card.id, rating, mode: 'choice', message, revealed: revealed.value };
  }
}

/** «Повторить» после ошибки записи: та же оценка той же карточки. */
async function retrySend(): Promise<void> {
  const failed = failure.value;
  if (!failed || sending.value) return;

  const card = current.value;
  if (!card || card.id !== failed.cardId) {
    failure.value = null;
    return;
  }

  // Ошибку снимаем: её либо заменит новая (сеть всё ещё лежит), либо карточка уйдёт.
  failure.value = null;

  if (failed.mode === 'choice') {
    const message = await sendReview(card, failed.rating, 'choice');
    if (message) {
      failure.value = {
        cardId: card.id,
        rating: failed.rating,
        mode: 'choice',
        message,
        revealed: failed.revealed,
      };
      return;
    }
    await refresh();
    return;
  }

  // Самооценка: тем же путём, что и первый ответ — карточка уйдёт из очереди
  // сразу, а при новой ошибке вернётся вместе с алертом.
  revealed.value = failed.revealed;
  await rateSelf(failed.rating);
}

/** «Далее» после разбора в режиме выбора. */
async function nextCard(): Promise<void> {
  const card = current.value;
  if (!card || !choiceState.value) return;

  advance(card.id);
  await refresh();
}

/** Главное действие по `Space` / `Enter`. */
function primaryAction(): void {
  const card = current.value;
  if (!card || reviewError.value) return;

  if (choiceMode.value) {
    if (choiceState.value) void nextCard();
    return;
  }

  revealed.value = true;
}

/** `1–4`: выбор варианта или оценка (смотря какой режим). */
function quickAction(rating: ReviewRating): void {
  const card = current.value;
  if (!card) return;

  if (choiceMode.value) {
    if (choiceState.value) return;
    const option = card.choices?.[REVIEW_RATINGS.indexOf(rating)];
    if (option) void chooseOption(option);
    return;
  }

  if (!revealed.value) return;
  void rateSelf(rating);
}

/** Настройки: сохранили лимит — перезапрашиваем очередь. */
async function onSettingsSaved(): Promise<void> {
  answeredIds.value = [];
  await refresh();
}

/** «Повторить» на ошибке загрузки. */
async function reload(): Promise<void> {
  await refresh();
}

/**
 * Шорткаты экрана.
 *
 * `Esc` объявлен **только пока открыты настройки**: Nuxt UI на каждом
 * совпадении делает `preventDefault()`, а reka-ui закрывает слой лишь при
 * `!defaultPrevented`. Безусловный `escape` съедал бы `Esc` у слоёв оболочки —
 * например, у панели «Настройки вида» в шапке (`ThemePanel`): она оставалась бы
 * открытой (критерий 13 задачи `03_theme_profiles_server`). Пока закрывать
 * нечего, `Esc` остаётся им (шорткат самой оболочки в `layouts/app.vue` тоже
 * условный — только на открытый drawer).
 */
type CardsShortcuts = Record<string, (() => void) | { handler: () => void }>;

const shortcuts = computed<CardsShortcuts>(() => {
  const config: CardsShortcuts = {
    space: () => primaryAction(),
    enter: () => primaryAction(),
    1: () => quickAction('again'),
    2: () => quickAction('hard'),
    3: () => quickAction('good'),
    4: () => quickAction('easy'),
  };
  if (settingsOpen.value) {
    config.escape = {
      handler: () => {
        settingsOpen.value = false;
      },
    };
  }
  return config;
});

defineShortcuts(shortcuts, { layoutIndependent: true });
</script>

<template>
  <!-- Ритм DESIGN.md §4: описание → 16px (space-y-4) → контент. Название раздела
       живёт в шапке оболочки, в контенте остаётся только скрытый `h1`. -->
  <div class="w-full space-y-4">
    <!-- Один `h1` раздела, визуально скрытый: крупного названия над описанием нет,
         первый видимый текст — описание (DESIGN.md §4). -->
    <header>
      <h1 class="sr-only">Карточки</h1>
      <p class="max-w-xl text-sm text-muted">
        Повторение слов из чтения с интервалами: то, что помните, вернётся позже,
        трудное — раньше. Оценка одна, расписание считает алгоритм.
      </p>
    </header>

    <!-- Счётчики дня -->
    <div class="grid grid-cols-3 gap-2 sm:gap-3">
      <div class="rounded-xl border border-default bg-elevated/60 p-3 text-center sm:p-4">
        <p class="text-xs text-muted">К повторению</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counters.due }}</p>
      </div>
      <div class="rounded-xl border border-default bg-elevated/60 p-3 text-center sm:p-4">
        <p class="text-xs text-muted">Новых осталось</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counters.newRemaining }}</p>
      </div>
      <div class="rounded-xl border border-default bg-elevated/60 p-3 text-center sm:p-4">
        <p class="text-xs text-muted">Сделано сегодня</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counters.done }}</p>
      </div>
    </div>

    <div class="space-y-1">
      <div class="flex items-center justify-between text-xs text-muted">
        <span>Прогресс дня</span>
        <span>{{ dayProgress }}%</span>
      </div>
      <UProgress :model-value="dayProgress" size="sm" aria-label="Прогресс дня" />
    </div>

    <!-- Переключатель режима и настройки -->
    <div class="flex flex-wrap items-center gap-3">
      <!-- Свитч режима — компактный трек (`size="md"`: 36×20, заливка на самой
           кнопке, поэтому форма «таблетки» правильная). Зона клика ≥ 36×36
           (`DESIGN.md` §5) добирается подписью: `label: 'py-2'` делает её 135×36,
           а `root.min-h-9` держит высоту строки 36px — как у кнопки «Новых в
           день» (`size="lg"`). Прямоугольник самой кнопки-трека остаётся 36×20:
           увеличить его до 36×36 и при этом сохранить вид «таблетки» нельзя без
           переноса заливки на дочерний элемент (`bg-clip-content`/`bg-clip-padding`
           в боксе 36px рисуют эллипс, а не пилюлю) — это правка темы `switch`
           (`app.config.ts`, слой 2), а не экрана. Глобальный `switch.size.lg` не
           трогаем — он нужен свитчам на `/reading` и `/design`. Подписи
           `description` нет: она давала вторую строку и растягивала ряд, а
           «четыре варианта перевода» и так следуют из режима. -->
      <USwitch
        v-model="withChoice"
        label="С выбором ответа"
        size="md"
        :ui="{
          root: 'min-h-9 items-center',
          base: 'h-9 bg-transparent data-[state=unchecked]:bg-transparent data-[state=checked]:bg-transparent',
          container:
            'h-5 w-9 rounded-full bg-accented transition-colors duration-200 ease-out has-[[data-state=checked]]:bg-primary',
          label: 'py-2',
        }"
      />

      <UButton
        icon="i-lucide-settings-2"
        color="neutral"
        variant="outline"
        size="lg"
        class="ml-auto"
        @click="settingsOpen = true"
      >
        Новых в день: {{ counters.newPerDay }}
      </UButton>
    </div>

    <!-- Неактивная продукция: кнопка видна, но ничего не делает (D26: LLM-грейдер позже) -->
    <div class="flex flex-wrap items-center gap-2">
      <UTooltip text="Появится вместе с репетитором (LLM)">
        <UButton
          icon="i-lucide-pen-line"
          color="neutral"
          variant="ghost"
          size="lg"
          aria-disabled="true"
          class="cursor-not-allowed opacity-60"
        >
          Определение своими словами
        </UButton>
      </UTooltip>
      <span class="text-xs text-muted">появится вместе с репетитором (LLM)</span>
    </div>

    <!-- Действие алерта — нейтральное и `lg`: soft-кнопка внутри soft-алерта
         складывала две полупрозрачные подложки и давала 4.07:1 на «Повторить»
         (ниже AA), а размер 80×24 не проходил тап-таргет (`DESIGN.md` §5). -->
    <UAlert
      v-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Карточки не загрузились"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: reload },
      ]"
    />

    <!-- Загрузка: скелетоны той же формы, что и карточка -->
    <template v-if="!loaded && !loadError">
      <USkeleton class="h-64 rounded-2xl" />
      <USkeleton class="h-12 rounded-lg" />
    </template>

    <!-- Карточка -->
    <template v-else-if="current">
      <CardsReviewCard
        :front="choiceMode ? prompt : cardFront(current)"
        :back="choiceMode ? correctChoice(current) : cardBack(current)"
        :context="current.lexeme.context"
        :front-label="choiceMode ? 'Слово' : frontLabel(current)"
        :back-label="choiceMode ? 'Перевод' : backLabel(current)"
        :direction="current.direction"
        :revealed="choiceMode ? choiceState !== null : revealed"
      />

      <UAlert
        v-if="reviewError"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        title="Ответ не сохранился"
        :description="reviewError"
        :actions="[
          { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: retrySend },
        ]"
        role="alert"
      />

      <!-- Режим выбора ответа -->
      <template v-if="choiceMode">
        <CardsChoiceOptions
          :choices="current.choices ?? []"
          :chosen="choiceState?.chosen ?? null"
          :correct="correctChoice(current)"
          :disabled="sending"
          @select="chooseOption"
        />

        <div v-if="choiceState" class="flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm text-muted">
            <template v-if="choiceState.rating === 'good'">Верно — карточка вернётся позже.</template>
            <template v-else>Неверно — карточка вернётся скоро.</template>
          </p>
          <UButton
            size="lg"
            icon="i-lucide-arrow-right"
            :disabled="sending || Boolean(reviewError)"
            @click="nextCard"
          >
            Далее
            <template #trailing>
              <UKbd size="sm">Space</UKbd>
            </template>
          </UButton>
        </div>
      </template>

      <!-- Режим самооценки -->
      <template v-else>
        <UButton
          v-if="!revealed"
          size="lg"
          block
          icon="i-lucide-eye"
          @click="revealed = true"
        >
          Показать ответ
          <template #trailing>
            <UKbd size="sm">Space</UKbd>
          </template>
        </UButton>

        <CardsRatingButtons
          v-else
          :options="current.options"
          :disabled="sending"
          @rate="rateSelf"
        />

        <p v-if="mode === 'choice' && !hasChoices(current)" class="text-xs text-muted">
          Для этого слова не хватает вариантов ответа — оцените себя сами.
        </p>
      </template>
    </template>

    <!-- Очередь на сегодня закончилась -->
    <UCard v-else-if="loaded && !loadError" :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-circle-check-big" class="mx-auto size-8 text-success" />
      <p class="mt-3 text-base font-medium text-highlighted">На сегодня всё</p>
      <p v-if="nextDueLabel" class="mt-1 text-sm text-muted">
        Следующее повторение: {{ nextDueLabel }}
      </p>
      <p v-else-if="counters.newTotal > 0" class="mt-1 text-sm text-muted">
        Новые карточки закончились на сегодня — лимит {{ counters.newPerDay }} в день.
      </p>
      <p v-else class="mt-1 text-sm text-muted">
        Слов пока нет: добавьте их из чтения — карточки появятся сами.
      </p>

      <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
        <UButton
          v-if="counters.newRemaining > 0"
          icon="i-lucide-refresh-cw"
          size="lg"
          @click="reload"
        >
          Новые карточки: ещё {{ counters.newRemaining }}
        </UButton>
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-settings-2"
          @click="settingsOpen = true"
        >
          Настроить лимит
        </UButton>
        <UButton v-if="nextDueLabel" to="/reading" color="neutral" variant="ghost" size="lg">
          Продолжить чтение
        </UButton>
      </div>
    </UCard>

    <CardsSettingsPanel
      v-model:open="settingsOpen"
      :new-per-day="counters.newPerDay"
      @saved="onSettingsSaved"
    />
  </div>
</template>
