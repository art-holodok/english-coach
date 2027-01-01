<script setup lang="ts">
import { useActivityTime } from '~/composables/useActivityTime';
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { CARDS_MODE_OPTIONS, useCardsMode } from '~/composables/useCardsMode';
import { useOnline } from '~/composables/useOnline';
import { useReviewOutbox } from '~/composables/useReviewOutbox';
import { formatDateTime } from '~/utils/datetime';
import {
  awaitingSyncLabel,
  newClientEventId,
  readSnapshot,
  snapshotToQueue,
  writeSnapshot,
  type CardsSnapshotResponse,
  type OfflineSnapshot,
} from '~/utils/offline-cards';
import type { ErrorTopicRef } from '~/utils/progress';
import {
  REVIEW_RATINGS,
  backLabel,
  cardBack,
  cardFront,
  choicePrompt,
  correctChoice,
  emptyCardsQueue,
  frontLabel,
  hasChoices,
  type CardsQueue,
  type ProductionGrade,
  type QueueCard,
  type ReviewMode,
  type ReviewRating,
  type ReviewResponse,
} from '~/utils/cards';

/**
 * /cards — экран повторения.
 *
 * Что здесь происходит: одна карточка за раз, и четыре режима ответа (`DESIGN.md`,
 * `useCardsMode`):
 *  - «Самооценка» — «Показать ответ», затем четыре кнопки с интервалами FSRS;
 *  - «С выбором» — четыре варианта перевода;
 *  - «Своими словами» (продукция, D26) — владелец пишет определение слова,
 *    модель `POST /api/reviews/production` предлагает оценку по смыслу вместе с
 *    близостью, обратной связью и ошибками, а итоговую оценку ставит он сам
 *    (`POST /api/reviews` с `mode = 'production'`);
 *  - «Упражнения» (D32, шаг 10.1) — вместо карточек дневной набор заданий на
 *    примитивах `mask`/`choice`/`typing`/`order` (`components/exercises/ExerciseFlow.vue`):
 *    задания по одному, разбор с эталонами и итог. Набор собирает и проверяет
 *    сервер (`GET /api/exercises/daily`, `POST /api/exercises/attempt`), поэтому
 *    счётчики и настройки дня в этом режиме скрыты (они про карточки), а офлайн
 *    он недоступен честно: вместо потока — объяснение и возврат к «Самооценке».
 *
 * Оценку применяет сервер, интервалы и счётчики дня тоже приходят с сервера:
 * клиент ничего не считает про FSRS и не форматирует даты (иначе SSR/браузер
 * разойдутся, `DESIGN.md` §8).
 *
 * Офлайн (D23) — про режимы карточек (`self`/`choice`). Без сети экран
 * продолжает работать узнаванием: очередь берётся из
 * снимка в IndexedDB (`GET /api/cards/snapshot` сохраняется при каждом успешном
 * онлайн-ответе), оценки копятся в outbox и уходят пачкой
 * (`POST /api/reviews/batch`), когда появляется связь. Поэтому у экрана есть
 * второй источник очереди, но **не** второе состояние: `useAsyncData` сам решает,
 * отдать данные сервера или снимок (`data.source`), а `answeredIds` по-прежнему
 * только скрывает отвеченное. Продукция офлайн недоступна честно: её проверяет
 * модель, поэтому вместо поля — объяснение и возврат к узнаванию. Упражнения —
 * тоже: задания собирает и проверяет сервер, поэтому в этом режиме без сети
 * вместо потока — объяснение и кнопка «К самооценке»; очередь карточек в режиме
 * упражнений вообще не запрашивается (снимок ей не нужен).
 *
 * Состояние экрана — из одного `useAsyncData` (без копий в `ref` + `watch`):
 * `answeredIds` хранит только «что оценено в этой сессии», поэтому карточка
 * исчезает из очереди сразу (оптимистичный переход), а при ошибке сети её id
 * убирается из списка и она возвращается. Очередь перезапрашивается после
 * каждого ответа — счётчики дня приходят свежими с сервера.
 *
 * Текст продуктивного ответа и разбор модели живут здесь же, а не в компоненте:
 * при ошибке сети модель недоступна, но написанное не должно пропасть.
 *
 * Клавиатура (`DESIGN.md` §3 — через `defineShortcuts`): `Space`/`Enter` —
 * показать ответ / проверить / подтвердить оценку модели, `1–4` — оценка в
 * самооценке и выбор варианта в режиме выбора, `Esc` — закрыть настройки.
 * `layoutIndependent` — чтобы работало и на русской раскладке (сравнение по
 * физической клавише). Пока фокус в поле ответа, `defineShortcuts` выключает их
 * сам (`usingInput`) — иначе цифры и пробел ломали бы набор текста.
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Заголовок вкладки: «Раздел · бренд». Бренд не хардкодим — в проде он
 * настраивается (`BRAND_TITLE`) и приходит из `useBranding()`.
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Карточки · ${brandTitle.value}`) });

const api = useApi();
const { mode, setMode } = useCardsMode();

// Активное время на экране — для «Плана» (этап 8.1). Вызов до первых `await`:
// композабл вешает `onMounted`/`onBeforeUnmount`. Офлайн-режим время не копит:
// в outbox оно не пишется (потеря замера допустима — see `useActivityTime`).
useActivityTime('cards');

/** Версия сборки — ею помечен офлайн-снимок (снимок другой сборки отбрасываем). */
const buildId = useRuntimeConfig().app.buildId;

/** Сеть: офлайн-пометка, запись в outbox вместо запроса на сервер. */
const { online } = useOnline();
const isOffline = computed(() => online.value === false);

// Очередь при переходе в офлайн **не** подменяем снимком: загруженные с сервера
// карточки свежее снимка (в нём нет тех, что уже оценены в этой сессии). Снимок
// читается только тогда, когда очередь получить не удалось — при загрузке экрана
// без сети (`useAsyncData` ниже).

/**
 * Режимы повторения — один выбор из четырёх, а не два свитча.
 *
 * `DESIGN.md` §5: сегмент из кнопок-пилюль (зона ≥ 36×36, `size="lg"`),
 * выбранный — `soft`, остальные — `outline` (тот же паттерн, что у режима
 * занятия на `/settings`); `aria-pressed` говорит скринридеру, что это
 * переключатель. Свитчей два не делаем: они могли бы включиться «вместе».
 * Подписи и иконки — `CARDS_MODE_OPTIONS` (тот же список на витрине `/design`).
 */
const modeOptions = CARDS_MODE_OPTIONS;

/** Режим «Упражнения» (D32, шаг 10.1): дневной набор вместо карточек. */
const exercisesMode = computed(() => mode.value === 'exercises');

/**
 * Упражнения офлайн недоступны: набор собирает и проверяет сервер. Не «тихо
 * деградируем» в самооценку — объясняем и предлагаем вернуться к ней.
 */
const exercisesOffline = computed(() => exercisesMode.value && isOffline.value);

/**
 * Обрыв сети (а не ответ сервера с ошибкой): у `$fetch` в этом случае нет
 * HTTP-статуса. Только тогда очередь берётся из снимка: `401`/`500` — это ответ
 * сервера, и подменять его старым снимком было бы враньём.
 */
function isNetworkFailure(error: unknown): boolean {
  const candidate = error as { status?: number; statusCode?: number; response?: { status?: number } };
  const status = candidate?.status ?? candidate?.statusCode ?? candidate?.response?.status;
  return typeof status !== 'number';
}

/**
 * Сохранить снимок для офлайна после успешного ответа очереди (перезапись).
 *
 * Берём `GET /api/cards/snapshot`: сервер уже отфильтровал всё лишнее (нет
 * `srsJson`, сроков и продукции), а форма снимка — один контракт с ручкой.
 * Счётчики кладём из очереди: снимок их не отдаёт, а офлайн-шапке нужно, сколько
 * было «к повторению» и «сделано сегодня». Ошибку глотаем: снимок — удобство,
 * а не источник правды (без него экран живёт онлайн).
 */
async function cacheSnapshot(queue: CardsQueue): Promise<void> {
  try {
    // `timeout`: снимок ждём перед показом карточек (см. обработчик ниже), поэтому
    // зависший запрос не должен держать экран.
    const snapshot = await api.request<CardsSnapshotResponse>('/cards/snapshot', { timeout: 5000 });
    const stored: OfflineSnapshot = {
      version: buildId,
      generatedAt: snapshot.generatedAt,
      newPerDay: snapshot.newPerDay,
      cards: snapshot.cards,
      counters: {
        due: queue.due,
        newTotal: queue.newTotal,
        newRemaining: queue.newRemaining,
        done: queue.done,
        newPerDay: queue.newPerDay,
      },
    };
    await writeSnapshot(stored);
  } catch {
    // Нет сети или ручка недоступна — остаётся прежний снимок.
  }
}

/**
 * Стоит ли писать снимок из текущего состояния `useAsyncData`.
 *
 * Снимок — это копия **ответа сервера**, поэтому писать его можно только когда
 * очередь действительно пришла с сервера. `source` ставит сам экран
 * (`CardsQueueSource`): `server` — живой ответ `GET /api/cards/queue` (и
 * холодная SSR-загрузка, и клиентский `refresh`), `snapshot`/`missing` —
 * офлайн-ветка. Из офлайн-ветки писать нельзя: перезапишем снимок им же, а при
 * `missing` — пустотой. Ошибку загрузки тоже пропускаем: `data` тогда пустая
 * (`default`), и снимок обнулился бы.
 *
 * `snapshotCachedOnClient` — снимок уже записан клиентским обработчиком
 * `useAsyncData` (переход по SPA или `refresh`): тогда `onMounted` второй раз тот
 * же `GET /api/cards/snapshot` не делает.
 */
let snapshotCachedOnClient = false;

function shouldCacheSnapshot(): boolean {
  if (snapshotCachedOnClient) return false;
  if (status.value !== 'success') return false;
  const current = data.value;
  if (!current) return false;
  return !current.source || current.source === 'server';
}

const { data, status, refresh, error: fetchError } = await useAsyncData<CardsQueue>(
  'cards-queue',
  async () => {
    try {
      const queue = await api.request<CardsQueue>('/cards/queue');
      // Снимок сохраняем до показа карточек: если пропадёт сеть сразу после
      // загрузки, офлайн-снимок уже должен лежать в IndexedDB. Только браузер —
      // на SSR IndexedDB нет.
      if (import.meta.client) {
        await cacheSnapshot(queue);
        snapshotCachedOnClient = true;
      }
      // `source` — чтобы `onMounted` не сохранял снимок второй раз самим
      // запросом, а `shouldCacheSnapshot` отличал ответ сервера от офлайн-ветки.
      return { ...queue, source: 'server' };
    } catch (error) {
      // Без сети (или при недоступном сервере) показываем снимок из IndexedDB.
      if (import.meta.client && isNetworkFailure(error)) {
        const snapshot = await readSnapshot(buildId);
        if (snapshot) return snapshotToQueue(snapshot);
        // Снимка ещё нет — честное пустое состояние (не «всё повторено»).
        return { ...emptyCardsQueue(), newPerDay: 0, source: 'missing' };
      }
      throw error;
    }
  },
  {
    // В режиме «Упражнения» очередь карточек не нужна: экран показывает поток
    // заданий, а лишний `GET /cards/queue` (и запись снимка) в этом режиме —
    // работа впустую. Вернулись к карточкам — `watch(mode)` догрузит очередь.
    immediate: mode.value !== 'exercises',
    default: (): CardsQueue => ({
      due: 0,
      newTotal: 0,
      newRemaining: 0,
      done: 0,
      newPerDay: 10,
      productionPerDay: 0,
      productionRemaining: 0,
      nextDueAt: null,
      cards: [],
    }),
  },
);

/**
 * Справочник тем — чтобы ошибки модели были подписаны словами, а не кодами.
 *
 * Сервер (`POST /api/reviews/production`) отдаёт только `topicCode`. Без
 * справочника ошибка не теряется — показываем код (так видно, что подписи не
 * пришли, вместо пустого места).
 *
 * Запрос идёт только когда нужен (режим продукции): в самооценке и узнавании
 * лишний запрос к серверу ни к чему. Переключили режим на клиенте — догружаем.
 */
const { data: topicList, refresh: refreshTopics } = await useAsyncData<ErrorTopicRef[]>(
  'error-topics',
  () => api.request<ErrorTopicRef[]>('/progress/topics'),
  { default: (): ErrorTopicRef[] => [], immediate: mode.value === 'production' },
);

const topicLabels = computed<Record<string, string>>(() =>
  Object.fromEntries((topicList.value ?? []).map((topic) => [topic.code, topic.labelRu])),
);

/* ───────────────────────── данные экрана ───────────────────────── */

/** Оценённые в этой сессии карточки: они сразу уходят из очереди. */
const answeredIds = ref<number[]>([]);

/**
 * Карточки, оценённые офлайн (D23). Сервер о них ещё не знает, поэтому счётчики
 * дня поправляем сами — иначе за весь офлайн-сеанс они не сдвинутся ни на один.
 * Список только про эту сессию: прошлые вкладки уже лежат в счётчиках снимка.
 */
const offlineAnsweredIds = ref<number[]>([]);

/**
 * Снимка ещё нет (первый заход без сети) — это отдельное состояние, а не
 * «ошибка загрузки» и не «на сегодня всё»: повторять нечего, но и не сломано.
 */
const missingSnapshot = computed(() => data.value?.source === 'missing');

/**
 * Пометки сети показываем только после монтирования: на сервере браузерного
 * состояния нет, а разметка обязана совпасть при гидрации (иначе `false` из
 * `navigator.onLine` даст расхождение).
 */
const clientReady = ref(false);

/**
 * Очередь оценок: счётчик «ждут связи», отправка пачкой, backoff и повтор по
 * событию `online` (см. `useReviewOutbox`). Сюда же — обновление очереди после
 * успеха: один `GET /api/cards/queue`, счётчики дня с сервера.
 */
const { pending, syncing, syncError, flush, enqueue, refreshPending } = useReviewOutbox({
  onFlushed: async () => {
    offlineAnsweredIds.value = [];
    await refresh();
  },
});

const cards = computed(() => data.value?.cards ?? []);
const queue = computed(() => cards.value.filter((card) => !answeredIds.value.includes(card.id)));
const current = computed<QueueCard | null>(() => queue.value[0] ?? null);

/**
 * Счётчики дня с поправкой на офлайн-оценки.
 *
 * Снимок не помнит, какая карточка была due, а какая новая, поэтому сначала
 * вычитаем из «к повторению», остаток — из новых: сумма всегда сходится с
 * остатком очереди, а не «замирает» на значении из снимка.
 */
const counters = computed(() => {
  const answeredOffline = offlineAnsweredIds.value.length;
  const dueBase = data.value?.due ?? 0;
  const answeredFromNew = Math.max(0, answeredOffline - dueBase);

  return {
    due: Math.max(0, dueBase - answeredOffline),
    newTotal: data.value?.newTotal ?? 0,
    newRemaining: Math.max(0, (data.value?.newRemaining ?? 0) - answeredFromNew),
    done: (data.value?.done ?? 0) + answeredOffline,
    newPerDay: data.value?.newPerDay ?? 10,
  };
});

/**
 * Строка состояния сети под счётчиками — одно место вместо двух алертов.
 *
 * Офлайн честно говорит, что будет с оценками; онлайн — что накопленное уже
 * отправляется или ждёт следующей возможности. `null` — всё синхронизировано,
 * экран не загромождён (состояние видно по счётчикам).
 */
const offlineNotice = computed(() => {
  if (!clientReady.value) return null;

  const waiting = pending.value > 0 ? awaitingSyncLabel(pending.value) : '';

  if (isOffline.value) {
    return {
      color: 'warning' as const,
      icon: 'i-lucide-cloud-off',
      title: 'Офлайн',
      description: waiting
        ? `Оценки сохранятся и отправятся, когда появится связь. ${waiting}.`
        : 'Оценки сохранятся и отправятся, когда появится связь.',
      retry: false,
    };
  }

  if (syncError.value) {
    return {
      color: 'error' as const,
      icon: 'i-lucide-circle-alert',
      title: 'Оценки не отправились',
      description: `${syncError.value}. ${waiting || 'Всё сохранено в браузере'}.`,
      retry: true,
    };
  }

  if (syncing.value) {
    return {
      color: 'info' as const,
      icon: 'i-lucide-refresh-cw',
      title: 'Отправляем оценки',
      description: 'Связь есть — досылаем накопленное на сервер.',
      retry: false,
    };
  }

  if (pending.value > 0) {
    return {
      color: 'info' as const,
      icon: 'i-lucide-clock',
      title: 'Ждут отправки',
      description: `${waiting} — отправим при первой возможности.`,
      retry: true,
    };
  }

  return null;
});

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
  /**
   * Ключ идемпотентности, с которым оценка уже отправлялась: «Повторить»
   * отправляет его же, поэтому повтор после обрыва не создает вторую запись.
   */
  clientEventId: string;
  /** Продукция: текст ответа — не теряется даже при ошибке записи. */
  answer?: string;
  /** Продукция: разбор модели — чтобы не проверять ответ второй раз. */
  grade?: ProductionGrade | null;
  /** Продукция: предложение модели, если владелец его переоценил. */
  llmRating?: ReviewRating;
}

const failure = ref<ReviewFailure | null>(null);
/** Текст ошибки записи для алерта (сеть/сервер) — с кнопкой «Повторить». */
const reviewError = computed(() => failure.value?.message ?? null);
/** Панель настроек. */
const settingsOpen = ref(false);

/** Режим выбора применим к текущей карточке: нужны 4 варианта с сервера. */
const choiceMode = computed(() => mode.value === 'choice' && hasChoices(current.value));

/** Режим продукции (`production`, D26). */
const productionMode = computed(() => mode.value === 'production');

/**
 * Продукция офлайн недоступна (D26): её проверяет модель, а ей нужна сеть.
 * Не «тихо деградируем» в самооценку — объясняем и предлагаем узнавание.
 */
const productionOffline = computed(() => productionMode.value && isOffline.value);

/* ───────────────────────── состояние продукции ───────────────────────── */

/**
 * Определение слова своими словами.
 *
 * Живёт на странице, а не в компоненте: если модель недоступна, написанное не
 * должно пропасть. Сбрасывается только при смене карточки — ответ относится к
 * конкретному слову и не переносится на следующее.
 */
const answer = ref('');
/** Разбор модели (предложение оценки, близость, ошибки). */
const grade = ref<ProductionGrade | null>(null);
/** Какой текст проверяли: если его поправили, разбор устарел. */
const checkedAnswer = ref('');
/** Идёт запрос к модели. */
const checking = ref(false);
/**
 * Неудачная проверка. «Лимит» и «модель недоступна» — разные сообщения: первое
 * говорит «вернитесь завтра», второе — «попробуйте позже», и путать их нельзя.
 */
const gradeError = ref<{ kind: 'limit' | 'llm' | 'other'; message: string } | null>(null);

/** Дневной лимит продукции — из счётчиков очереди (сервер считает его сам). */
const productionPerDay = computed(() => data.value?.productionPerDay ?? 0);
const productionRemaining = computed(() => data.value?.productionRemaining ?? 0);

/** Лимит исчерпан: вместо поля — объяснение и возврат к узнаванию. */
const productionLimitReached = computed(
  () => productionMode.value && productionRemaining.value <= 0,
);

/**
 * Объяснение лимита — то же, что говорит сервер (`429 production_limit`), но
 * своими словами и с «что делать». Ноль в настройках — это выключенная
 * продукция, а не «сегодня не осталось»: сообщения разные.
 */
const productionLimitMessage = computed(() =>
  productionPerDay.value > 0
    ? `Продуктивных повторов на сегодня не осталось — ${productionPerDay.value} из ${productionPerDay.value}. Вернитесь завтра или повторите карточку в режиме самооценки.`
    : 'Продуктивные повторы выключены в настройках — повторите карточку в режиме самооценки или выбора.',
);

/** Ответ поправили после проверки: разбор ниже относится к прежнему тексту. */
const answerStale = computed(
  () => Boolean(grade.value) && answer.value.trim() !== checkedAnswer.value,
);

/** Режим выбора: вопрос — всегда слово (варианты — переводы). */
const choicePromptText = computed(() => (current.value ? choicePrompt(current.value) : ''));

/**
 * Что показать на карточке: у каждого режима своё лицо и оборот.
 *
 * Продукция показывает **слово и контекст**, оборот скрыт (`contextOnFront`):
 * владелец пишет определение по памяти, а перевод видеть нельзя.
 */
const cardView = computed(() => {
  const card = current.value;
  if (!card) return null;

  if (productionMode.value) {
    return {
      front: card.lexeme.text,
      back: cardBack(card),
      frontLabel: 'Слово',
      backLabel: backLabel(card),
      revealed: false,
      contextOnFront: true,
    };
  }

  if (choiceMode.value) {
    return {
      front: choicePromptText.value,
      back: correctChoice(card),
      frontLabel: 'Слово',
      backLabel: 'Перевод',
      revealed: choiceState.value !== null,
      contextOnFront: false,
    };
  }

  return {
    front: cardFront(card),
    back: cardBack(card),
    frontLabel: frontLabel(card),
    backLabel: backLabel(card),
    revealed: revealed.value,
    contextOnFront: false,
  };
});

/**
 * Сменилась карточка — начинаем с «лица». Исключение — та же карточка вернулась
 * после ошибки записи (`rollback`): тогда восстанавливаем открытый ответ (и
 * разбор модели в продукции) и оставляем ошибку с «Повторить» на месте.
 */
watch(
  () => current.value?.id,
  (id) => {
    const failed = failure.value;
    if (failed) {
      if (failed.cardId === id) {
        revealed.value = failed.revealed;
        choiceState.value = null;
        answer.value = failed.answer ?? '';
        grade.value = failed.grade ?? null;
        checkedAnswer.value = (failed.answer ?? '').trim();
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
    resetProduction();
  },
);

/**
 * Переключили режим посреди карточки. Если ответ в режиме выбора уже записан,
 * уходим к следующей карточке: иначе то же слово можно было бы оценить второй
 * раз подряд (в режиме самооценки). Незаписанный ответ (ошибка сети) не трогаем:
 * у него есть «Повторить», и переключение режима не должно его выбрасывать.
 *
 * Разбор модели при смене режима снимаем (он принадлежит продукции), а
 * написанный текст оставляем: владелец мог уйти в самооценку из-за недоступной
 * модели и вернуться.
 */
watch(mode, () => {
  // Вернулись из «Упражнений» в режим карточек: в упражнениях очередь не
  // запрашивалась (`immediate` выключен), поэтому догружаем её — иначе экран
  // показал бы пустоту вместо карточек.
  if (!exercisesMode.value && status.value !== 'success') void refresh();

  if (reviewError.value) return;
  revealed.value = false;
  grade.value = null;
  checkedAnswer.value = '';
  gradeError.value = null;
  // Подписи тем нужны только здесь — догружаем при входе в продукцию.
  if (productionMode.value && !(topicList.value?.length ?? 0)) void refreshTopics();
  if (choiceState.value && current.value) void nextCard();
});

/* ───────────────────────── действия ───────────────────────── */

/** Карточка отвечена: убираем из очереди. */
function advance(id: number): void {
  answeredIds.value = [...answeredIds.value, id];
  revealed.value = false;
  choiceState.value = null;
  failure.value = null;
  // Ответ и разбор принадлежат карточке: на следующее слово они не переезжают.
  resetProduction();
}

/** Сброс продуктивного ответа: новое слово — чистый лист. */
function resetProduction(): void {
  answer.value = '';
  grade.value = null;
  checkedAnswer.value = '';
  gradeError.value = null;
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
  extra: { answer?: string; llmRating?: ReviewRating },
  clientEventId: string,
): Promise<string | null> {
  sending.value = true;
  try {
    await api.request<ReviewResponse>('/reviews', {
      method: 'POST',
      // `clientEventId` делает запись идемпотентной: если ответ сервера потерялся
      // и владелец нажал «Повторить», вторая запись не появится (D23).
      body: { cardId: card.id, rating, mode: reviewMode, clientEventId, ...extra },
    });
    return null;
  } catch (e: any) {
    return e?.data?.message || 'Ответ не сохранился — проверьте соединение';
  } finally {
    sending.value = false;
  }
}

/**
 * Офлайн-оценка → outbox (D23).
 *
 * `answeredAt` фиксирует момент **ответа**, а не отправки: сервер запишет его в
 * `reviews.reviewed_at`, поэтому вчерашняя оценка не станет сегодняшней. Если
 * сеть успела вернуться между нажатием и записью — досылаем сразу.
 *
 * `false` — браузер не дал сохранить (приватный режим, запрет хранилища): тогда
 * карточка не должна тихо пропасть, вызывающий код вернёт её на место.
 */
async function enqueueOfflineReview(
  card: QueueCard,
  rating: ReviewRating,
  reviewMode: 'self' | 'choice',
): Promise<boolean> {
  const stored = await enqueue({
    clientEventId: newClientEventId(),
    cardId: card.id,
    rating,
    mode: reviewMode,
    answeredAt: new Date().toISOString(),
  });

  if (!stored) return false;

  offlineAnsweredIds.value = [...offlineAnsweredIds.value, card.id];
  if (!isOffline.value) await flush();
  return true;
}

/** Самооценка: сразу показываем следующую карточку, ответ дописываем следом. */
async function rateSelf(rating: ReviewRating, clientEventId = newClientEventId()): Promise<void> {
  const card = current.value;
  if (!card || sending.value) return;

  // Офлайн: вместо запроса — outbox; карточка переходит к следующей сразу.
  if (isOffline.value) {
    advance(card.id);
    const stored = await enqueueOfflineReview(card, rating, 'self');
    if (!stored) {
      failure.value = {
        cardId: card.id,
        rating,
        mode: 'self',
        message: 'Не удалось сохранить оценку в браузере — разрешите хранилище сайта и повторите',
        revealed: revealed.value,
        clientEventId,
      };
      rollback(card.id);
    }
    return;
  }

  const wasRevealed = revealed.value;
  advance(card.id);
  const message = await sendReview(card, rating, 'self', {}, clientEventId);
  if (message) {
    // Ошибка: карточка возвращается на место, ответ и «Повторить» — вместе с ней.
    failure.value = { cardId: card.id, rating, mode: 'self', message, revealed: wasRevealed, clientEventId };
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

  // Офлайн: оценка уходит в очередь, а разбор и «Далее» работают как обычно
  // (карточка исчезнет при переходе к следующей).
  if (isOffline.value) {
    const stored = await enqueueOfflineReview(card, rating, 'choice');
    if (!stored) {
      failure.value = {
        cardId: card.id,
        rating,
        mode: 'choice',
        message: 'Не удалось сохранить оценку в браузере — разрешите хранилище сайта и повторите',
        revealed: revealed.value,
        clientEventId: newClientEventId(),
      };
    }
    return;
  }

  const clientEventId = newClientEventId();
  const message = await sendReview(card, rating, 'choice', {}, clientEventId);
  if (message) {
    // Карточка остаётся на экране, разбор не теряется — можно повторить отправку.
    failure.value = { cardId: card.id, rating, mode: 'choice', message, revealed: revealed.value, clientEventId };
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
    // Офлайн-ответ повторяем в очередь, а не в сеть: связи всё равно нет.
    if (isOffline.value) {
      const stored = await enqueueOfflineReview(card, failed.rating, 'choice');
      if (!stored) {
        failure.value = {
          ...failed,
          message: 'Не удалось сохранить оценку в браузере — разрешите хранилище сайта',
        };
      }
      return;
    }

    const message = await sendReview(card, failed.rating, 'choice', {}, failed.clientEventId);
    if (message) {
      failure.value = {
        cardId: card.id,
        rating: failed.rating,
        mode: 'choice',
        message,
        revealed: failed.revealed,
        clientEventId: failed.clientEventId,
      };
      return;
    }
    await refresh();
    return;
  }

  // Продукция: тот же текст ответа, тот же разбор и та же итоговая оценка.
  if (failed.mode === 'production') {
    const message = await sendReview(
      card,
      failed.rating,
      'production',
      {
        answer: (failed.answer ?? '').trim() || undefined,
        llmRating: failed.llmRating,
      },
      failed.clientEventId,
    );
    if (message) {
      failure.value = { ...failed, message };
      return;
    }
    await refresh();
    return;
  }

  // Самооценка: тем же путём, что и первый ответ — карточка уйдёт из очереди
  // сразу, а при новой ошибке вернётся вместе с алертом. Ключ идемпотентности
  // тот же: повтор не создаст вторую запись.
  revealed.value = failed.revealed;
  await rateSelf(failed.rating, failed.clientEventId);
}

/** «Далее» после разбора в режиме выбора. */
async function nextCard(): Promise<void> {
  const card = current.value;
  if (!card || !choiceState.value) return;

  advance(card.id);
  // Офлайн очередь перезапрашивать не у чего: локальное состояние уже верное.
  if (!isOffline.value) await refresh();
}

/* ───────────────────────── продукция: проверка и оценка ───────────────────────── */

/**
 * «Проверить» — `POST /api/reviews/production`. Ручка только **предлагает**
 * оценку: FSRS она не двигает, поэтому отказ модели не блокирует карточку.
 *
 * Ошибки разбираем по-разному (`cards.controller.ts`):
 *  - `429 production_limit` — лимит дня, это не «ошибка»: объясняем и обновляем
 *    счётчики (очередь покажет `productionRemaining = 0`);
 *  - `503` / `llm_unavailable` — репетитора нет: текст ответа остаётся в поле,
 *    отправку можно повторить, узнавание в это время работает;
 *  - всё остальное — общий алерт с текстом сервера.
 */
async function checkAnswer(): Promise<void> {
  const card = current.value;
  const text = answer.value.trim();
  if (!card || !text || checking.value || sending.value) return;
  if (productionLimitReached.value) return;
  // Продукцию проверяет модель: без сети проверять нечем (D26).
  if (productionOffline.value) return;

  checking.value = true;
  gradeError.value = null;

  try {
    const result = await api.request<ProductionGrade>('/reviews/production', {
      method: 'POST',
      body: { cardId: card.id, answer: text },
    });
    // Пока ждали модель, карточка или режим могли смениться — чужой разбор не
    // показываем: он про другое слово.
    if (current.value?.id !== card.id || !productionMode.value) return;
    grade.value = result;
    checkedAnswer.value = text;
  } catch (e: any) {
    const status = e?.status ?? e?.statusCode ?? e?.response?.status;
    const code = e?.data?.code;
    if (current.value?.id !== card.id) return;

    if (code === 'production_limit' || status === 429) {
      gradeError.value = { kind: 'limit', message: productionLimitMessage.value };
      // Счётчики приходят с сервера: без обновления экран показывал бы остаток,
      // которого уже нет.
      await refresh();
      return;
    }

    if (code === 'llm_unavailable' || code === 'llm_no_key' || status === 503) {
      gradeError.value = {
        kind: 'llm',
        message:
          'Репетитор сейчас недоступен — попробуйте позже или повторите карточку в режиме самооценки. Ответ сохранён: его можно отправить ещё раз.',
      };
      return;
    }

    gradeError.value = {
      kind: 'other',
      message: e?.data?.message || 'Не удалось проверить ответ — попробуйте ещё раз',
    };
  } finally {
    checking.value = false;
  }
}

/**
 * Итоговая оценка в продукции (право переоценки, D26).
 *
 * Подтвердил предложение модели — `llmRating` не нужен (сервер запишет то, что
 * предложил градер); переоценил — отправляем его отдельным полем, чтобы в
 * строке `reviews` были видны оба факта: «модель сказала hard, владелец — good».
 *
 * Оптимистично, как в остальных режимах: карточка уходит из очереди сразу, при
 * ошибке возвращается вместе с ответом и разбором.
 */
async function rateProduction(rating: ReviewRating): Promise<void> {
  const card = current.value;
  if (!card || sending.value || productionLimitReached.value) return;
  // Офлайн продукция недоступна: оценку без модели сервер всё равно не ждёт.
  if (productionOffline.value) return;

  const text = answer.value.trim();
  const suggested = grade.value?.suggestedRating ?? null;
  const savedGrade = grade.value;
  const savedAnswer = answer.value;
  const llmRating = suggested && suggested !== rating ? suggested : undefined;
  const clientEventId = newClientEventId();

  advance(card.id);
  const message = await sendReview(
    card,
    rating,
    'production',
    {
      answer: text || undefined,
      llmRating,
    },
    clientEventId,
  );

  if (message) {
    failure.value = {
      cardId: card.id,
      rating,
      mode: 'production',
      message,
      revealed: false,
      clientEventId,
      answer: savedAnswer,
      grade: savedGrade,
      llmRating,
    };
    rollback(card.id);
    return;
  }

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

  if (productionMode.value) {
    // Офлайн продукция недоступна — клавиатура тоже не должна делать вид, что она есть.
    if (productionOffline.value) return;
    if (productionLimitReached.value || checking.value || sending.value) return;
    // Модель уже дала предложение — главное действие теперь «подтвердить».
    const suggested = grade.value?.suggestedRating;
    if (suggested) {
      void rateProduction(suggested);
      return;
    }
    void checkAnswer();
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

  if (productionMode.value) {
    if (productionOffline.value) return;
    // Оценка без разбора доступна только тогда, когда модель отказала: владелец
    // вправе оценить себя сам, не дожидаясь репетитора.
    if (!grade.value && !gradeError.value) return;
    void rateProduction(rating);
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

/** «Отправить снова» на пометке «оценки ждут связи»/«не отправились». */
function retryFlush(): void {
  void flush();
}

/** «Повторить» на ошибке загрузки. */
async function reload(): Promise<void> {
  await refresh();
}

/**
 * Старт экрана: показать «ждут связи» и дослать накопленное (D23).
 *
 * Порядок важен:
 *  1) прочитать outbox — счётчик виден сразу, ещё до запросов;
 *  2) без сети — перечитать очередь: SSR-разметка могла прийти из кеша
 *     сервис-воркера со старой очередью, а снимок в IndexedDB свежее;
 *  3) с сетью — отправить накопленное (открытие экрана — один из моментов
 *     отправки; backoff при сбое `useReviewOutbox` берёт на себя).
 *
 * В режиме «Упражнения» офлайн-механика карточек не работает: очередь не
 * запрашивалась (`immediate` выключен), снимок не нужен, а накопленное из
 * прошлых офлайн-оценок всё равно досылаем (оно про карточки).
 */
onMounted(async () => {
  clientReady.value = true;
  await refreshPending();

  if (exercisesMode.value) {
    await flush();
    return;
  }

  if (isOffline.value) {
    await refresh();
    return;
  }

  // После холодной SSR-загрузки обработчик `useAsyncData` отработал на сервере,
  // где IndexedDB нет, поэтому снимок пишем здесь, на клиенте. Когда очередь
  // пришла клиентским запросом (`refresh`, переход по SPA), снимок уже записан
  // обработчиком; офлайн-ветку (`snapshot`/`missing`) и ошибку загрузки
  // `shouldCacheSnapshot` отсекает.
  const queueData = data.value;
  if (queueData && shouldCacheSnapshot()) await cacheSnapshot(queueData);

  await flush();
});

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
 *
 * В режиме «Упражнения» шорткаты страницы выключены совсем: у потока заданий
 * свои (`components/exercises/ExerciseFlow.vue` — `1..4`, `Enter`, `Backspace`), а
 * `defineShortcuts` не делит клавиши между двумя экземплярами — оба сработали бы
 * разом и оценка карточки «съела» бы выбор варианта.
 */
type CardsShortcuts = Record<string, (() => void) | { handler: () => void }>;

const shortcuts = computed<CardsShortcuts>(() => {
  if (exercisesMode.value) return {};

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
  <!-- Название и описание раздела живут в шапке оболочки (подсказка у названия):
       в контенте остаётся только скрытый `h1` для структуры и скринридера. -->
  <div class="w-full space-y-4">
    <h1 class="sr-only">Карточки</h1>

    <!-- Счётчики дня, прогресс дня и пометка сети — про карточки: в режиме
         «Упражнения» они бы спорили с прогрессом по заданиям, поэтому скрыты. -->
    <div v-if="!exercisesMode" class="grid grid-cols-3 gap-2 sm:gap-3">
      <div class="rounded-xl border border-default bg-elevated/60 p-3 text-center sm:p-4">
        <p class="text-sm text-muted">К повторению</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counters.due }}</p>
      </div>
      <div class="rounded-xl border border-default bg-elevated/60 p-3 text-center sm:p-4">
        <p class="text-sm text-muted">Новых осталось</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counters.newRemaining }}</p>
      </div>
      <div class="rounded-xl border border-default bg-elevated/60 p-3 text-center sm:p-4">
        <p class="text-sm text-muted">Сделано сегодня</p>
        <p class="mt-1 text-2xl font-semibold text-highlighted">{{ counters.done }}</p>
      </div>
    </div>

    <div v-if="!exercisesMode" class="space-y-1">
      <div class="flex items-center justify-between text-sm text-muted">
        <span>Прогресс дня</span>
        <span>{{ dayProgress }}%</span>
      </div>
      <UProgress :model-value="dayProgress" size="sm" aria-label="Прогресс дня" />
    </div>

    <!-- Состояние сети: офлайн говорит, что оценки не потеряются, а «ждут
         связи» — что накопленное уже лежит в очереди, а не пропало. -->
    <UAlert
      v-if="!exercisesMode && offlineNotice"
      :color="offlineNotice.color"
      variant="soft"
      :icon="offlineNotice.icon"
      :title="offlineNotice.title"
      :description="offlineNotice.description"
      role="status"
      :actions="
        offlineNotice.retry
          ? [
              {
                label: 'Отправить снова',
                color: 'neutral',
                variant: 'outline',
                size: 'lg',
                onClick: retryFlush,
              },
            ]
          : []
      "
    />

    <!-- Режим повторения и настройки -->
    <div class="flex flex-wrap items-center gap-3">
      <!-- Сегмент режима: `role="group"` + `aria-pressed` — это один выбор из
           четырёх, а не четыре независимых переключателя. Кнопки-пилюли `size="lg"`
           (`DESIGN.md` §4/§5: зона ≥ 36×36, радиус — только из `app.config.ts`),
           выбранный — `soft`, остальные — `outline` (тот же вид, что у режима
           занятия на `/settings`). Свитчей два не делаем: они могли бы быть
           включены одновременно, а режимы взаимоисключающие. На 390px кнопки
           переносятся на вторую строку — горизонтального скролла нет. -->
      <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Режим повторения">
        <UButton
          v-for="option in modeOptions"
          :key="option.value"
          color="neutral"
          :variant="mode === option.value ? 'soft' : 'outline'"
          size="lg"
          :icon="option.icon"
          :aria-pressed="mode === option.value"
          @click="setMode(option.value)"
        >
          {{ option.label }}
        </UButton>
      </div>

      <UButton
        v-if="!exercisesMode"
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

    <!-- Режим «Упражнения» (D32, шаг 10.1): дневной набор на примитивах вместо
         карточек. Без сети он недоступен честно — задания собирает и проверяет
         сервер, поэтому вместо потока объяснение и возврат к «Самооценке». -->
    <template v-if="exercisesMode">
      <div v-if="exercisesOffline" class="space-y-3 rounded-xl border border-default p-4">
        <p class="text-base font-medium text-highlighted">Упражнения офлайн недоступны</p>
        <p class="text-sm text-muted">
          Задания собирает и проверяет сервер — для этого нужна связь. Самооценка и выбор
          работают офлайн: оценки сохранятся и отправятся, когда появится связь.
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <UButton
            size="lg"
            color="neutral"
            variant="outline"
            icon="i-lucide-eye"
            @click="setMode('self')"
          >
            К самооценке
          </UButton>
        </div>
      </div>

      <!-- Ссылка «К карточкам» в итоге набора здесь не нужна: мы уже в «Карточках»,
           режим переключается сегментом выше. -->
      <ExercisesExerciseFlow v-else :show-cards-link="false" />
    </template>

    <!-- Карточки: три режима повторения (самооценка, выбор, продукция) -->
    <template v-else>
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
        v-if="cardView"
        :front="cardView.front"
        :back="cardView.back"
        :context="current.lexeme.context"
        :front-label="cardView.frontLabel"
        :back-label="cardView.backLabel"
        :direction="current.direction"
        :revealed="cardView.revealed"
        :context-on-front="cardView.contextOnFront"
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

      <!-- Режим «Своими словами» (продукция, D26) -->
      <template v-else-if="productionMode">
        <!-- Офлайн: продукцию проверяет модель, поэтому поля нет — есть объяснение
             и возврат к узнаванию (D26/D23). -->
        <div v-if="productionOffline" class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-base font-medium text-highlighted">Своими словами офлайн недоступно</p>
          <p class="text-sm text-muted">
            Продуктивный ответ проверяет репетитор — для этого нужна связь. Самооценка и выбор
            работают офлайн: оценки сохранятся и отправятся, когда появится связь.
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              size="lg"
              color="neutral"
              variant="outline"
              icon="i-lucide-eye"
              @click="setMode('self')"
            >
              К самооценке
            </UButton>
            <UButton
              size="lg"
              color="neutral"
              variant="outline"
              icon="i-lucide-list-checks"
              :disabled="!hasChoices(current)"
              @click="setMode('choice')"
            >
              С выбором ответа
            </UButton>
          </div>
        </div>

        <!-- Лимит дня: не поле, а объяснение и возврат к узнаванию. -->
        <div v-else-if="productionLimitReached" class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-base font-medium text-highlighted">Продуктивные повторы на сегодня закончились</p>
          <p class="text-sm text-muted">{{ productionLimitMessage }}</p>
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              size="lg"
              color="neutral"
              variant="outline"
              icon="i-lucide-eye"
              @click="setMode('self')"
            >
              К самооценке
            </UButton>
            <UButton
              size="lg"
              color="neutral"
              variant="outline"
              icon="i-lucide-list-checks"
              :disabled="!hasChoices(current)"
              @click="setMode('choice')"
            >
              С выбором ответа
            </UButton>
          </div>
        </div>

        <template v-else>
          <!-- Деградация без модели: текст ответа остаётся в поле, узнавание работает. -->
          <UAlert
            v-if="gradeError"
            :color="gradeError.kind === 'llm' ? 'warning' : 'error'"
            variant="soft"
            :icon="gradeError.kind === 'llm' ? 'i-lucide-cloud-off' : 'i-lucide-circle-alert'"
            :title="
              gradeError.kind === 'llm'
                ? 'Репетитор сейчас недоступен'
                : gradeError.kind === 'limit'
                  ? 'Лимит продуктивных повторов'
                  : 'Проверка не удалась'
            "
            :description="gradeError.message"
            role="alert"
            :actions="
              gradeError.kind === 'llm'
                ? [
                    {
                      label: 'К самооценке',
                      color: 'neutral',
                      variant: 'outline',
                      size: 'lg',
                      onClick: () => setMode('self'),
                    },
                  ]
                : []
            "
          />

          <CardsProductionAnswer
            v-model="answer"
            :grade="grade"
            :checking="checking"
            :topic-labels="topicLabels"
            @check="checkAnswer"
          />

          <p v-if="answerStale" class="text-sm text-muted">
            Ответ изменился — нажмите «Проверить», чтобы обновить разбор.
          </p>

          <!-- Право переоценки (D26): предложение модели предвыбрано, остальные
               три оценки рядом. После отказа модели тоже показываем кнопки —
               владелец вправе оценить себя сам, не дожидаясь репетитора. -->
          <CardsRatingButtons
            v-if="grade || gradeError"
            :options="current.options"
            :suggested="grade?.suggestedRating ?? null"
            :disabled="sending"
            @rate="rateProduction"
          />
        </template>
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

        <p v-if="mode === 'choice' && !hasChoices(current)" class="text-sm text-muted">
          Для этого слова не хватает вариантов ответа — оцените себя сами.
        </p>
      </template>
    </template>

    <!-- Снимка нет (первый заход без сети): это не ошибка и не «всё повторено» —
         нужно один раз открыть экран с интернетом. -->
    <UCard v-else-if="missingSnapshot" :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-cloud-off" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">Офлайн-снимка ещё нет</p>
      <p class="mt-1 text-sm text-muted">
        Сначала откройте повторение с интернетом — офлайн-снимка ещё нет. После этого карточки
        будут открываться и без сети.
      </p>
      <UButton class="mt-5" size="lg" icon="i-lucide-refresh-cw" @click="reload">
        Попробовать снова
      </UButton>
    </UCard>

    <!-- Очередь на сегодня закончилась -->
    <UCard v-else-if="loaded && !loadError" :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-circle-check-big" class="mx-auto size-8 text-success" />
      <p class="mt-3 text-base font-medium text-highlighted">
        {{ data?.source === 'snapshot' ? 'На сегодня всё повторено' : 'На сегодня всё' }}
      </p>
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
          v-if="counters.newRemaining > 0 && !isOffline"
          icon="i-lucide-refresh-cw"
          size="lg"
          @click="reload"
        >
          Новые карточки: ещё {{ counters.newRemaining }}
        </UButton>
        <UButton
          v-if="!isOffline"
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

    </template>

    <!-- Настройки — про лимит карточек: в режиме упражнений панель не нужна. -->
    <CardsSettingsPanel
      v-if="!exercisesMode"
      v-model:open="settingsOpen"
      :new-per-day="counters.newPerDay"
      @saved="onSettingsSaved"
    />
  </div>
</template>
