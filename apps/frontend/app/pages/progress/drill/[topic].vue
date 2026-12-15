<script setup lang="ts">
import { useActivityTime } from '~/composables/useActivityTime';
import { useBranding } from '~/composables/useBranding';
import type {
  DrillAnswerPayload,
  DrillAttemptResult,
  DrillTask,
  DrillTaskList,
} from '~/utils/progress';
import { drillTaskKey, drillVerdict } from '~/utils/progress';

/**
 * /progress/drill/:topic — мини-отработка «исправь предложение» (D29).
 *
 * Как идёт: одно задание за раз. Ученик пишет исправленную фразу, `Enter`
 * проверяет (последнее — отправляет попытку). Сервер сравнивает с эталоном
 * (регистр, пробелы и финальная пунктуация не важны) и возвращает разбор
 * «было / стало» — правильный вариант показывается только после ответа,
 * иначе упражнение превращается в переписывание.
 *
 * Итог в конце: «4 из 5 — тема идёт на поправку» или «тема остаётся в фокусе».
 * Ответы уходят одним запросом с `startedAt` начала отработки: повторная
 * отправка идемпотентна и не задваивает события журнала.
 *
 * Задания собираются из **своих** ошибок по теме; если их меньше пяти — добираются
 * шаблонными фразами из рецепта темы (это делает сервер).
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Бренд для заголовка вкладки — из `useBranding()` (не хардкодим: в проде он
 * настраивается `BRAND_TITLE`). Вызов — до первых `await`: композабл внутри
 * работает с `useAsyncData`.
 */
const { title: brandTitle } = useBranding();

const route = useRoute();
const api = useApi();

const topicCode = String(route.params.topic ?? '').trim();
if (!topicCode) {
  throw createError({ statusCode: 404, statusMessage: 'Тема отработки не найдена' });
}

/** Момент начала отработки — ключ идемпотентности попытки. */
const startedAt = ref(new Date().toISOString());

// Активное время на экране — для «Плана» (этап 8.1): отработки учитываются
// отдельным модулем `drills` (в микс разделов не входят). До первых `await`.
useActivityTime('drills');

const { data, status, error: fetchError, refresh } = await useAsyncData<DrillTaskList>(
  `drill-tasks:${topicCode}`,
  () => api.request<DrillTaskList>('/drills', { params: { topic: topicCode } }),
  {
    default: () => ({ topic: { code: topicCode, labelRu: topicCode }, tasks: [] }),
  },
);

const tasks = computed<DrillTask[]>(() => data.value?.tasks ?? []);
const topicLabel = computed(() => data.value?.topic.labelRu ?? topicCode);

/**
 * Заголовок вкладки — по содержимому (тема отработки).
 */
useHead({ title: computed(() => `Прогресс · ${topicLabel.value} · ${brandTitle.value}`) });

/** Номер текущего задания (0-based). */
const index = ref(0);
const current = computed<DrillTask | null>(() => tasks.value[index.value] ?? null);
const isLast = computed(() => index.value >= tasks.value.length - 1);

/** Ответы по ключу задания: `e12` / `t0`. */
const answers = ref<Record<string, string>>({});
const draft = ref('');

/** Результат попытки: показывается вместо заданий. */
const attempt = ref<DrillAttemptResult | null>(null);
const submitting = ref(false);
const submitError = ref<string | null>(null);

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Задания не загрузились';
});

/** Сохранить набранное и перейти дальше (или отправить попытку). */
async function next(): Promise<void> {
  const task = current.value;
  if (!task) return;

  answers.value[drillTaskKey(task)] = draft.value.trim();
  draft.value = '';

  if (!isLast.value) {
    index.value += 1;
    return;
  }

  await submit();
}

/**
 * «Пропустить» — ответить пусто. Так честнее, чем запрещать идти дальше:
 * сервер посчитает задание неверным и покажет разбор.
 */
async function skip(): Promise<void> {
  const task = current.value;
  if (!task) return;
  answers.value[drillTaskKey(task)] = '';
  draft.value = '';
  if (isLast.value) {
    await submit();
    return;
  }
  index.value += 1;
}

/** Отправить попытку целиком. */
async function submit(): Promise<void> {
  if (submitting.value) return;
  submitting.value = true;
  submitError.value = null;

  const payload: DrillAnswerPayload[] = tasks.value.map((task) => ({
    eventId: task.eventId,
    templateIndex: task.templateIndex,
    answer: answers.value[drillTaskKey(task)] ?? '',
  }));

  try {
    attempt.value = await api.request<DrillAttemptResult>('/drills/attempt', {
      method: 'POST',
      body: { topic: topicCode, startedAt: startedAt.value, answers: payload },
    });
  } catch (e: any) {
    submitError.value = e?.data?.message || 'Не удалось проверить ответы — проверьте соединение';
  } finally {
    submitting.value = false;
  }
}

/** Начать заново: новый `startedAt`, потому что это уже другая попытка. */
function restart(): void {
  attempt.value = null;
  submitError.value = null;
  answers.value = {};
  draft.value = '';
  index.value = 0;
  startedAt.value = new Date().toISOString();
}

async function backToProgress(): Promise<void> {
  await navigateTo('/progress');
}

/* `Enter` на экране итога — вернуться в прогресс: клавиатура ускоряет то же
   действие, что и кнопка (`DESIGN.md` §3: горячая клавиша дублирует видимую). */
type PageShortcuts = Record<string, { usingInput?: boolean | string; handler: () => void }>;

const pageShortcuts = computed<PageShortcuts>(() => {
  if (!attempt.value) return {} as PageShortcuts;
  return {
    enter: {
      usingInput: true,
      handler: () => {
        void backToProgress();
      },
    },
  };
});

defineShortcuts(pageShortcuts);
</script>

<template>
  <div class="w-full space-y-5">
    <header class="space-y-2">
      <div class="flex items-start gap-2">
        <UButton
          to="/progress"
          color="neutral"
          variant="ghost"
          size="lg"
          icon="i-lucide-arrow-left"
          aria-label="Вернуться в прогресс"
        />
        <div class="min-w-0 flex-1">
          <p class="text-xs uppercase tracking-wider text-muted">Отработка · 5 минут</p>
          <h1 class="truncate text-2xl font-semibold tracking-tight text-highlighted">
            {{ topicLabel }}
          </h1>
        </div>
      </div>
    </header>

    <div v-if="status === 'pending'" class="space-y-3" aria-hidden="true">
      <USkeleton class="h-2 w-full rounded-full" />
      <USkeleton class="h-40 rounded-xl" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Отработка не открылась"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
        { label: 'В прогресс', color: 'neutral', variant: 'ghost', size: 'lg', to: '/progress' },
      ]"
    />

    <!-- Заданий нет: материал ещё не набрался -->
    <UCard v-else-if="tasks.length === 0" variant="subtle">
      <div class="flex flex-col items-center gap-2 py-4 text-center">
        <UIcon name="i-lucide-timer" class="size-8 text-muted" />
        <p class="text-sm font-medium text-highlighted">Пока нечего отрабатывать</p>
        <p class="max-w-sm text-sm text-muted">
          Задания собираются из ваших ошибок по этой теме. Позанимайтесь — и отработка
          появится.
        </p>
        <UButton to="/progress" size="lg" class="mt-1">В прогресс</UButton>
      </div>
    </UCard>

    <!-- Итог: счёт, разбор «было / стало» и выход -->
    <section v-else-if="attempt" class="space-y-4" aria-labelledby="drill-result-title">
      <UCard>
        <div class="space-y-2">
          <p class="text-xs uppercase tracking-wider text-muted">Итог</p>
          <h2 id="drill-result-title" class="text-lg font-medium text-highlighted">
            {{ drillVerdict(attempt) }}
          </h2>
          <UProgress
            :model-value="attempt.percent"
            :max="100"
            size="sm"
            :aria-label="`Верных ответов: ${attempt.percent} процентов`"
          />
          <p class="text-sm text-muted">
            {{ attempt.correct }} из {{ attempt.total }} верно.
            <template v-if="attempt.closed">
              Тема закрыта: новых ошибок после отработки нет.
            </template>
            <template v-else-if="attempt.success">
              Ошибок стало меньше — тема идёт на поправку.
            </template>
            <template v-else>
              Пока рано закрывать: тема остаётся в фокусе, разбор ниже.
            </template>
          </p>
        </div>
      </UCard>

      <ul class="space-y-2">
        <li
          v-for="(result, i) in attempt.results"
          :key="`${result.eventId ?? `t${result.templateIndex}`}-${i}`"
        >
          <ProgressDrillResultItem
            :excerpt="result.excerpt"
            :expected="result.expected"
            :your-answer="result.yourAnswer"
            :correct="result.correct"
          />
        </li>
      </ul>

      <div class="flex flex-wrap items-center gap-2">
        <UButton size="lg" icon="i-lucide-arrow-left" @click="backToProgress">
          Вернуться в прогресс
        </UButton>
        <UButton color="neutral" variant="outline" size="lg" icon="i-lucide-rotate-ccw" @click="restart">
          Ещё раз
        </UButton>
        <span class="text-xs text-muted">Enter — вернуться</span>
      </div>
    </section>

    <!-- Задание: по одному, Enter проверяет -->
    <section v-else-if="current" class="space-y-4">
      <div class="flex items-center justify-between gap-2 text-xs text-muted">
        <span v-if="current.source === 'template'">Задание из подборки темы</span>
        <span v-else>Из ваших ошибок</span>
        <span>{{ index + 1 }} / {{ tasks.length }}</span>
      </div>

      <ProgressDrillQuestion
        v-model="draft"
        :excerpt="current.excerpt"
        :index="index"
        :total="tasks.length"
        :is-last="isLast"
        :submitting="submitting"
        @next="next"
        @skip="skip"
      />

      <UAlert
        v-if="submitError"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        title="Проверка не прошла"
        :description="submitError"
        role="alert"
        :actions="[
          { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => submit() },
        ]"
      />
    </section>
  </div>
</template>
