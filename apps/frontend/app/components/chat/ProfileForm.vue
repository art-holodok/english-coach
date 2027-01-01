<script setup lang="ts">
import {
  LEVEL_ITEMS,
  LEVEL_PLACEHOLDER,
  PROFILE_LIMITS,
  profileTopicKey,
  profileTopicSuggestions,
  type LearnerProfile,
  type ProfileError,
  type ProfilePatch,
} from '~/utils/chat';
import type { ProgressOverview } from '~/utils/progress';

/**
 * Форма профиля ученика — то, из чего собирается подсказка репетитору.
 *
 * Разметка полей повторяет то, что реально уходит в системный промпт: уровень,
 * цели, частые ошибки (тема и, если есть, пример) и методика. Ничего «для красоты»
 * здесь нет — если поле не влияет на ответ модели, его тут не должно быть.
 *
 * **Уровень только для чтения** (D29): его вычисляет сервер по свидетельствам
 * (сигналы дистилляции + плотность ошибок, с гистерезисом), владелец его не
 * выбирает и не подтверждает. Поэтому селект заблокирован и в `PATCH` не уходит:
 * редактируются только цели, частые ошибки и методика — то, что и правда
 * принадлежит владельцу. История уровней живёт в разделе «Прогресс».
 *
 * «Уровень не выбран» — это `undefined`, а не пустая строка: `USelect` не
 * принимает `''` как значение пункта.
 *
 * Пределы (`PROFILE_LIMITS`) — зеркало серверного DTO: форма не даёт отправить
 * заведомо неверное, сервер всё равно перепроверит.
 *
 * В частых ошибках обязательна **только тема**: пример фразы — по желанию
 * (владелец часто помнит тему, но не фразу). Поле «Тема» — `UInputMenu` в
 * режиме autocomplete: по фокусу/клику оно показывает темы, которые репетитор
 * уже зафиксировал в журнале (`GET /api/progress`, темы с `events > 0` и не
 * закрытые). Список — подсказка, а не выбор: вписать свою тему можно всегда, и
 * если журнал не ответил, форма работает как обычный ручной ввод.
 */
const props = withDefaults(
  defineProps<{
    /** Профиль с сервера. */
    profile: LearnerProfile;
    /** Идёт сохранение. */
    saving?: boolean;
    /** Ошибка сохранения/загрузки (показывается над формой). */
    error?: string | null;
    /**
     * Режим витрины (`/design`): запросов на сервер нет.
     *
     * Витрина открывается и гостем, а `GET /api/progress` под JWT — без
     * флага запрос отвечал бы `401` в консоль. В демо подсказки не грузятся,
     * поле «Тема» работает как обычный ручной ввод — как у `PlanSurvey` /
     * `GoalForm`.
     */
    demo?: boolean;
  }>(),
  { saving: false, error: null, demo: false },
);

const emit = defineEmits<{ save: [patch: ProfilePatch]; cancel: [] }>();

const api = useApi();

/** Строка ошибки в форме: `key` — только для `v-for`, в API он не уходит. */
interface ErrorRow extends ProfileError {
  key: number;
}

let rowCounter = 0;
const nextKey = () => (rowCounter += 1);

/**
 * Темы-подсказки из журнала — один запрос на открытие формы.
 *
 * Панель создаёт форму после загрузки профиля, поэтому запрос уходит на setup.
 * Любой сбой (сеть, пустой журнал) гасится в пустой список: подсказки —
 * необязательная роскошь, форма не должна зависеть от прогресса.
 *
 * В демо-режиме (`/design`) запроса нет вовсе: витрина открывается гостем, а
 * `GET /api/progress` — под JWT, и `401` в консоли — это ошибка страницы, а не
 * её вид. Подсказок просто нет — поле «Тема» остаётся ручным вводом.
 */
const suggestedTopics = ref<string[]>([]);

async function loadSuggestedTopics(): Promise<void> {
  try {
    const overview = await api.request<ProgressOverview | null>('/progress');
    suggestedTopics.value = profileTopicSuggestions(overview);
  } catch {
    suggestedTopics.value = [];
  }
}

if (!props.demo) void loadSuggestedTopics();

const level = ref<string | undefined>(props.profile.level ?? undefined);
const goalsText = ref(props.profile.goals.join('\n'));
const methodNotes = ref(props.profile.method?.notes ?? '');
const errorRows = ref<ErrorRow[]>(
  props.profile.errors.map((error) => ({ ...error, key: nextKey() })),
);

/** Профиль перечитали (панель открыли заново) — форма показывает свежие данные. */
watch(
  () => props.profile,
  (profile) => {
    level.value = profile.level ?? undefined;
    goalsText.value = profile.goals.join('\n');
    methodNotes.value = profile.method?.notes ?? '';
    errorRows.value = profile.errors.map((error) => ({ ...error, key: nextKey() }));
  },
);

/** Цели: одна строка — одна цель (пустые строки не считаются). */
const goals = computed(() =>
  goalsText.value
    .split('\n')
    .map((goal) => goal.trim())
    .filter((goal) => goal.length > 0),
);

/** Заполненные ошибки: строки, где не заполнено ничего, просто игнорируются. */
const filledErrors = computed(() =>
  errorRows.value
    .map((row) => ({
      kind: row.kind.trim(),
      example: row.example.trim(),
      lastSeen: row.lastSeen,
    }))
    .filter((row) => row.kind.length > 0 || row.example.length > 0),
);

/** Текст ошибки формы — `null`, когда всё в порядке. */
const validationError = computed<string | null>(() => {
  if (goals.value.length > PROFILE_LIMITS.goals) {
    return `Целей не может быть больше ${PROFILE_LIMITS.goals}`;
  }
  if (goals.value.some((goal) => goal.length > PROFILE_LIMITS.goal)) {
    return `Цель длиннее ${PROFILE_LIMITS.goal} символов — сократите`;
  }
  if (filledErrors.value.length > PROFILE_LIMITS.errors) {
    return `Ошибок не может быть больше ${PROFILE_LIMITS.errors}`;
  }
  // Пример необязателен, тема — обязательна: без неё строку нечего хранить.
  if (filledErrors.value.some((row) => !row.kind)) {
    return 'У ошибки заполнен пример, но не тема — впишите тему';
  }
  if (methodNotes.value.length > PROFILE_LIMITS.method) {
    return `Методика длиннее ${PROFILE_LIMITS.method} символов — сократите`;
  }
  return null;
});

/** Что уйдёт в `PATCH /api/profile` — без уровня: он только для чтения (D29). */
const patch = computed<ProfilePatch>(() => ({
  goals: goals.value,
  errors: filledErrors.value,
  method: { notes: methodNotes.value.trim() },
}));

/** Исходное состояние — чтобы не отправлять запрос без изменений. */
const baseline = computed(() =>
  JSON.stringify({
    goals: props.profile.goals,
    errors: props.profile.errors.map((error) => ({
      kind: error.kind,
      example: error.example,
      lastSeen: error.lastSeen,
    })),
    method: { notes: props.profile.method?.notes ?? '' },
  }),
);
const dirty = computed(() => JSON.stringify(patch.value) !== baseline.value);

const canSave = computed(() => !props.saving && !validationError.value && dirty.value);

function addError(): void {
  if (errorRows.value.length >= PROFILE_LIMITS.errors) return;
  errorRows.value = [
    ...errorRows.value,
    { key: nextKey(), kind: '', example: '', lastSeen: new Date().toISOString() },
  ];
}

function removeError(key: number): void {
  errorRows.value = errorRows.value.filter((row) => row.key !== key);
}

/** Ключ открытого списка подсказок: свой у каждой строки, `null` — все закрыты. */
const openRowKey = ref<number | null>(null);

/**
 * Подсказки для конкретной строки: темы из журнала без тех, что уже выбраны в
 * других строках (повторять одну и ту же тему в двух ошибках незачем), плюс
 * текущая тема строки — иначе выбранная подпись исчезла бы из списка.
 */
function topicItemsFor(row: ErrorRow): string[] {
  const own = profileTopicKey(row.kind);
  const used = new Set(
    errorRows.value
      .filter((other) => other.key !== row.key)
      .map((other) => profileTopicKey(other.kind))
      .filter((key) => key.length > 0),
  );
  return suggestedTopics.value.filter((label) => {
    const key = profileTopicKey(label);
    return key === own || !used.has(key);
  });
}

/**
 * Открытие списка — под нашим контролем: когда подсказывать нечего (журнал
 * пуст или `/progress` не ответил), список не открывается вовсе — ни по фокусу,
 * ни при наборе. Форма при этом работает как обычное поле ввода.
 */
function onRowOpenChange(row: ErrorRow, open: boolean): void {
  if (open && topicItemsFor(row).length === 0) return;
  openRowKey.value = open ? row.key : null;
}

/**
 * `Esc` при открытом списке подсказок закрывает **только список**.
 *
 * Панель профиля закрывается шорткатом страницы (`/chat/:id`, `defineShortcuts`
 * с `usingInput: true`) — он слушает `keydown` на `window`, то есть видит любое
 * `Esc` из поля. Без перехвата одно нажатие закрывало и список, и панель.
 * Поэтому, пока список этой строки открыт, `Esc` ловим на самом поле: гасим
 * всплытие (событие не доходит ни до страницы, ни до слоя `reka-ui`, который
 * тоже слушает `window`) и закрываем список своей ручкой `openRowKey`. Фокус
 * остаётся в поле «Тема», повторный `Esc` (список уже закрыт) уходит дальше и
 * закрывает панель как раньше.
 */
function onRowEscape(row: ErrorRow, event: KeyboardEvent): void {
  if (openRowKey.value !== row.key) return;
  event.preventDefault();
  event.stopPropagation();
  openRowKey.value = null;
}

/**
 * Ввод темы: значение из autocomplete-поля (или выбор пункта) пишется в строку.
 *
 * Обрезаем по пределу сразу: `maxlength` у `UInputMenu` нет (это не нативный
 * инпут в типах компонента), а сервер всё равно ответит на длинную тему 400.
 */
function setRowKind(row: ErrorRow, value: unknown): void {
  row.kind = String(value ?? '').slice(0, PROFILE_LIMITS.kind);
}

/** Подпись поля темы для скринридера: тема в подписи, чтобы строки различались. */
function kindAriaLabel(row: ErrorRow): string {
  const kind = row.kind.trim();
  return kind ? `Тема ошибки: ${kind}` : 'Тема ошибки';
}

function submit(): void {
  if (!canSave.value) return;
  emit('save', patch.value);
}
</script>

<template>
  <div class="space-y-5">
    <UFormField
      label="Уровень"
      name="profile-level"
      description="Определяется автоматически по вашим занятиям — менять не нужно"
    >
      <!-- Уровень только для чтения: его считает сервер (D29), а не владелец. -->
      <USelect
        v-model="level"
        :items="LEVEL_ITEMS"
        :placeholder="LEVEL_PLACEHOLDER"
        disabled
        size="lg"
        class="w-full"
      />
    </UFormField>

    <UFormField
      label="Цели"
      name="profile-goals"
      description="По одной цели в строке: «сдать IELTS 6.5», «свободно говорить на встречах»"
      :error="goals.length > PROFILE_LIMITS.goals ? `Не больше ${PROFILE_LIMITS.goals} целей` : undefined"
    >
      <UTextarea
        v-model="goalsText"
        :rows="3"
        :maxrows="6"
        autoresize
        size="lg"
        class="w-full"
        placeholder="сдать IELTS 6.5"
      />
    </UFormField>

    <div class="space-y-2">
      <div class="flex items-end justify-between gap-2">
        <div>
          <p class="text-sm font-medium text-highlighted">Частые ошибки</p>
          <p class="text-sm text-muted">
            Тема — из журнала занятий или своя; пример фразы можно не писать
          </p>
        </div>
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-plus"
          :disabled="errorRows.length >= PROFILE_LIMITS.errors"
          @click="addError"
        >
          Добавить
        </UButton>
      </div>

      <p v-if="errorRows.length === 0" class="rounded-lg border border-dashed border-default p-3 text-sm text-muted">
        Пока ни одной: добавьте первую — например, «артикли». Пример фразы можно не
        писать.
      </p>

      <div
        v-for="row in errorRows"
        :key="row.key"
        class="space-y-2 rounded-lg border border-default p-3"
      >
        <div class="flex flex-wrap items-start gap-2">
          <!--
            Тема — autocomplete: по фокусу/клику показываем темы из журнала
            (те, что репетитор уже заметил), но вписать свою можно всегда.
            `open` держим сами (`onRowOpenChange`): без подсказок список не
            открывается совсем. Стрелки/`Enter` обрабатывает reka-ui, `Esc` при
            открытом списке гасим здесь (`onRowEscape`), чтобы страница его не
            увидела и панель не закрылась первым нажатием.
          -->
          <UInputMenu
            :model-value="row.kind"
            mode="autocomplete"
            :items="topicItemsFor(row)"
            :ui="{ item: 'min-h-9', trailing: 'w-9 justify-center pe-0' }"
            :open="openRowKey === row.key"
            open-on-focus
            open-on-click
            :reset-search-term-on-blur="false"
            placeholder="Тема: артикли"
            size="lg"
            class="min-w-0 flex-1"
            :aria-label="kindAriaLabel(row)"
            @update:model-value="(value: unknown) => setRowKind(row, value)"
            @update:open="(value: boolean) => onRowOpenChange(row, value)"
            @keydown.escape="(event: KeyboardEvent) => onRowEscape(row, event)"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="lg"
            icon="i-lucide-trash-2"
            :aria-label="`Удалить ошибку ${row.kind || ''}`"
            @click="removeError(row.key)"
          />
        </div>
        <UInput
          v-model="row.example"
          :maxlength="PROFILE_LIMITS.example"
          placeholder="Пример (необязательно): I go to the school"
          size="lg"
          class="w-full"
          :aria-label="`Пример ошибки ${row.kind || ''}`"
        />
      </div>
    </div>

    <UFormField
      label="Методика"
      name="profile-method"
      description="Как вести занятие: что разбирать, чего избегать, сколько новых слов давать"
    >
      <UTextarea
        v-model="methodNotes"
        :rows="3"
        :maxrows="8"
        autoresize
        size="lg"
        class="w-full"
        placeholder="Меньше грамматики, больше разговора; новые слова — по 3–5 за сообщение"
      />
    </UFormField>

    <UAlert
      v-if="validationError && dirty"
      color="warning"
      variant="soft"
      icon="i-lucide-triangle-alert"
      title="Проверьте форму"
      :description="validationError"
    />

    <UAlert
      v-if="error"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Не сохранилось"
      :description="error"
      role="alert"
    />

    <div class="flex items-center justify-end gap-2">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        label="Отмена"
        :disabled="saving"
        @click="emit('cancel')"
      />
      <UButton
        size="lg"
        icon="i-lucide-check"
        label="Сохранить"
        :loading="saving"
        :disabled="!canSave"
        @click="submit"
      />
    </div>
  </div>
</template>
