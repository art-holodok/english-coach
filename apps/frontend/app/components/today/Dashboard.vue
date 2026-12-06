<script setup lang="ts">
/**
 * «Дашборд» — рабочий экран вошедшего владельца (главная).
 *
 * Композиция — 1:1 с макетом `/preview`: приветствие, полоса показателей, панель
 * 2/3 + 1/3 («План на сегодня» и «Последние занятия» слева; «Слово дня», «Что
 * подтянуть», «Активность за неделю» справа). Макетные классы `glass-panel`,
 * `short:` и `accent-*` не переносятся — только роли и токены (`DESIGN.md` §1–2).
 *
 * Данные (всё SSR, стабильные ключи, один запрос на блок):
 *  - `/progress` — один раз, отсюда и в полосу («слов в словаре»), и в «Что подтянуть»
 *    (`topics` — до трёх тем с частыми ошибками), и в карточку фокуса (`focus`);
 *  - `/cards/queue` — `due` + `newRemaining`: сколько слов к повторению;
 *  - `/sessions?limit=5` — последние занятия и `weekCount` за неделю;
 *  - `/lexemes/word-of-day` — слово дня (выбор детерминированный, на сервере);
 *  - `/app-opens/stats` — единственное объявление в приложении (ключ `app-opens-stats`):
 *    отсюда `streak` для полосы и дни недели для виджета `WeekActivity` (проп `stats`).
 *    Второго `useAsyncData` с тем же ключом быть не должно — Nuxt ругается
 *    `[NUXT_E3004] Incompatible options detected` и опции не разделяет.
 *
 * Час суток для приветствия кладём в payload (`useState`): сервер (UTC) и браузер
 * (местное время) иначе отрендерили бы разный текст и гидрация бы разошлась.
 */
import { useAuth } from '~/composables/useAuth';
import { useApi } from '~/composables/useApi';
import type { AppOpensStats } from '~/utils/app-opens';
import { emptyCardsQueue, type CardsQueue } from '~/utils/cards';
import { emptySessionList, type ChatSessionList } from '~/utils/chat';
import { dateOnly, hourOfDay } from '~/utils/datetime';
import type { WordOfDay } from '~/utils/lexemes';
import { emptyProgressOverview, type ProgressOverview } from '~/utils/progress';
import { displayName, greetingByHour, wordsLabel } from '~/utils/today';

const api = useApi();
const { user } = useAuth();

/**
 * Час суток в зоне экрана. `useState` сериализуется в payload SSR: клиент берёт
 * готовое значение сервера и не пересчитывает «своим» временем — поэтому
 * «Доброе утро» не превращается в «Добрый вечер» после гидрации.
 */
const hour = useState('today-hour', () => hourOfDay());

/**
 * «Сегодня» по календарю сервера — для подписей «Вчера / 3 дня назад».
 * Тоже в payload: считать дату в браузере значит разойтись с сервером.
 */
const today = useState('today-date', () => dateOnly());

const { data: progress, status: progressStatus } = await useAsyncData<ProgressOverview>(
  'today-progress',
  () => api.request<ProgressOverview>('/progress'),
  { default: emptyProgressOverview },
);

const { data: queue, status: queueStatus } = await useAsyncData<CardsQueue>(
  'today-cards-queue',
  () => api.request<CardsQueue>('/cards/queue'),
  { default: emptyCardsQueue },
);

const { data: sessionList, status: sessionsStatus } = await useAsyncData<ChatSessionList>(
  'today-sessions',
  () => api.request<ChatSessionList>('/sessions', { query: { limit: 5 } }),
  { default: emptySessionList },
);

const { data: word, status: wordStatus } = await useAsyncData<WordOfDay | null>(
  'today-word-of-day',
  () => api.request<WordOfDay | null>('/lexemes/word-of-day'),
  {
    default: () => null,
    // Пустой словарь сервер отдаёт пустым телом (Nest не сериализует `null`) —
    // приводим его к `null`, чтобы шаблон работал с одним значением «слова нет».
    transform: (value) => (value && typeof value === 'object' ? (value as WordOfDay) : null),
  },
);

const { data: appOpens, status: appOpensStatus } = await useAsyncData<AppOpensStats | null>(
  'app-opens-stats',
  () => api.request<AppOpensStats>('/app-opens/stats'),
  { default: () => null },
);

/** Первая загрузка блока: до ответа показываем скелетон той же формы. */
const progressLoading = computed(() => progressStatus.value === 'pending');
const queueLoading = computed(() => queueStatus.value === 'pending');
const sessionsLoading = computed(() => sessionsStatus.value === 'pending');
const wordLoading = computed(() => wordStatus.value === 'pending');
const appOpensLoading = computed(() => appOpensStatus.value === 'pending');

/** Счётчики повторения: очередь дня (повторение + оставшиеся новые). */
const due = computed(() => queue.value?.due ?? 0);
const newRemaining = computed(() => queue.value?.newRemaining ?? 0);
const wordsToReview = computed(() => due.value + newRemaining.value);

/** Приветствие: «Доброе утро, Alex» — имя из логина, час из payload. */
const greeting = computed(() => {
  const hello = greetingByHour(hour.value);
  const name = displayName(user.value?.login);
  return name ? `${hello}, ${name}` : hello;
});

/** Строка под приветствием: сколько слов ждёт и что в плане на сегодня. */
const subtitle = computed(() => {
  if (wordsToReview.value > 0) {
    return `${wordsLabel(wordsToReview.value)} к повторению, в плане — повторение карточек.`;
  }
  return 'Повторений нет — в плане пока только разговор с репетитором.';
});

const sessions = computed(() => sessionList.value?.items ?? []);

/** «Продолжить» ведёт в последнее занятие, а если их нет — в занятия. */
const continueTo = computed(() => {
  const last = sessions.value[0];
  return last ? `/chat/${last.id}` : '/chat';
});

/** Полоса показателей: 4 метрики из четырёх источников. */
const statItems = computed(() => [
  {
    label: 'дней подряд',
    value: appOpens.value ? appOpens.value.streak : null,
  },
  {
    label: 'слова к повторению',
    value: queueStatus.value === 'error' ? null : wordsToReview.value,
  },
  {
    label: 'слов в словаре',
    value: progressStatus.value === 'error' ? null : (progress.value?.totals.lexemes ?? 0),
  },
  {
    label: 'занятия за неделю',
    value: sessionsStatus.value === 'error' ? null : (sessionList.value?.weekCount ?? 0),
  },
]);

const statsLoading = computed(
  () => appOpensLoading.value || queueLoading.value || progressLoading.value || sessionsLoading.value,
);

const focus = computed(() => progress.value?.focus ?? []);

/**
 * Все темы окна — источник блока «Что подтянуть».
 *
 * `focus` сюда не подходит: по правилу D29 в нём не больше двух тем для отработок,
 * и витрина на нём показывала две строки вместо трёх частых ошибок.
 */
const topics = computed(() => progress.value?.topics ?? []);
</script>

<template>
  <!-- Ритм макета: панели с шагом 12px (16px на lg), без внутренних прокруток. -->
  <div class="flex flex-col gap-3 lg:gap-4">
    <TodayGreeting :greeting="greeting" :subtitle="subtitle" :continue-to="continueTo" />

    <!-- Отработка дня (D29): одна короткая практика по теме в фокусе. Компонент
         сам решает, показываться ли (нет темы или уже отработано — ничего). -->
    <ProgressTodayDrillCard />

    <TodayStats :items="statItems" :loading="statsLoading" />

    <!-- Одна панель с разделами: слева план и занятия, справа слово дня,
         слабые места и активность за неделю (макет `/preview`). -->
    <section class="surface-panel grid lg:grid-cols-3">
      <div class="flex min-w-0 flex-col lg:col-span-2">
        <TodayPlan :due="due" :new-remaining="newRemaining" :loading="queueLoading" />
        <TodaySessions :sessions="sessions" :today="today" :loading="sessionsLoading" />
      </div>

      <div
        class="flex min-w-0 flex-col divide-y divide-default border-t border-default lg:border-t-0 lg:border-l"
      >
        <TodayWord :word="word" :loading="wordLoading" />
        <TodayWeakSpots :topics="topics" :focus="focus" :loading="progressLoading" />

        <!-- Активность за неделю: тот же виджет, что был на главной, но без своей
             рамки — он живёт разделом внутри панели. Данные — пропом из единственного
             запроса `/app-opens/stats` выше (своих запросов у виджета нет). -->
        <div class="px-4 py-3 sm:px-5">
          <WeekActivity :stats="appOpens" :loading="appOpensLoading" embedded />
        </div>
      </div>
    </section>
  </div>
</template>
