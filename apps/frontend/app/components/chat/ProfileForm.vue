<script setup lang="ts">
import {
  LEVEL_ITEMS,
  LEVEL_PLACEHOLDER,
  PROFILE_LIMITS,
  type LearnerProfile,
  type ProfileError,
  type ProfilePatch,
} from '~/utils/chat';

/**
 * Форма профиля ученика — то, из чего собирается подсказка репетитору.
 *
 * Разметка полей повторяет то, что реально уходит в системный промпт: уровень,
 * цели, частые ошибки с примерами и методика. Ничего «для красоты» здесь нет —
 * если поле не влияет на ответ модели, его тут не должно быть.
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
 */
const props = withDefaults(
  defineProps<{
    /** Профиль с сервера. */
    profile: LearnerProfile;
    /** Идёт сохранение. */
    saving?: boolean;
    /** Ошибка сохранения/загрузки (показывается над формой). */
    error?: string | null;
  }>(),
  { saving: false, error: null },
);

const emit = defineEmits<{ save: [patch: ProfilePatch]; cancel: [] }>();

/** Строка ошибки в форме: `key` — только для `v-for`, в API он не уходит. */
interface ErrorRow extends ProfileError {
  key: number;
}

let rowCounter = 0;
const nextKey = () => (rowCounter += 1);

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
  if (filledErrors.value.some((row) => !row.kind || !row.example)) {
    return 'У каждой ошибки нужны и тема, и пример';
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
          <p class="text-xs text-muted">
            Тема и пример фразы — репетитор будет обращать на них внимание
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

      <p v-if="errorRows.length === 0" class="rounded-lg border border-dashed border-default p-3 text-xs text-muted">
        Пока ни одной: добавьте первую — например, «артикли» и «I go to the school».
      </p>

      <div
        v-for="row in errorRows"
        :key="row.key"
        class="space-y-2 rounded-lg border border-default p-3"
      >
        <div class="flex flex-wrap items-start gap-2">
          <UInput
            v-model="row.kind"
            :maxlength="PROFILE_LIMITS.kind"
            placeholder="Тема: артикли"
            size="lg"
            class="min-w-0 flex-1"
            :aria-label="`Тема ошибки ${row.kind || ''}`"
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
          placeholder="Пример: I go to the school"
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
