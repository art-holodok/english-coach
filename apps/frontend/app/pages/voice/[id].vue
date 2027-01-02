<script setup lang="ts">
import { useActivityTime } from '~/composables/useActivityTime';
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import {
  TTS_SPEED_DEFAULT,
  TTS_SPEED_MAX,
  TTS_SPEED_MIN,
  TTS_SPEED_STEP,
  VOICE_TEXTS,
  formatTtsSpeed,
  normalizeStopWords,
  normalizeTtsSpeed,
} from '~/utils/speech';
import {
  emptySessionDetail,
  type ChatSessionDetail,
} from '~/utils/chat';

/**
 * /voice/:id — голосовой режим занятия (задача 12.3, D24).
 *
 * Полноэкранный экран без ленты сообщений: в центре большой круг-кнопка
 * (`VoiceOrb`), под ним строка статуса (`aria-live`), внизу — ползунок
 * скорости голоса и «Настройки голоса» (стоп-слова). Реплики уходят в то же
 * занятие (`POST /api/sessions/:id/messages`, kind=chat), ответ озвучивается, и
 * цикл сам возвращается к записи (`useVoiceSession`).
 *
 * Лейаут отключён (`layout: false`): это отдельный экран-панель, а не страница
 * внутри оболочки с рейлом; на мобильном он занимает всю ширину и высоту
 * (`100svh`). Выход — крестик в правом верхнем углу или `Esc`.
 *
 * Скорость речи — общая `settings.speech.ttsSpeed`: ползунок сразу применяет
 * значение к озвучке и сохраняет его с короткой задержкой (частичный `PATCH`
 * `/api/settings`, стоп-слова не трогаются). Стоп-слова живут в
 * `settings.speech.stopWords` и правятся панелью `VoiceSettingsPanel`.
 */
definePageMeta({ layout: false, middleware: ['auth'] });

const { title: brandTitle } = useBranding();

const route = useRoute();
const api = useApi();
const toast = useToast();

const sessionId = Number(route.params.id);
if (!Number.isInteger(sessionId) || sessionId <= 0) {
  throw createError({ statusCode: 404, statusMessage: 'Занятие не найдено' });
}

/** Время в занятии — тот же модуль `chat`, что и у `/chat/:id` (этап 8.1). */
useActivityTime('chat');

interface VoiceSettingsResponse {
  speech?: {
    ttsSpeed?: number;
    stopWords?: string[];
  };
}

const { data: sessionData } = await useAsyncData<ChatSessionDetail>(
  `chat-session:${sessionId}`,
  () => api.request<ChatSessionDetail>(`/sessions/${sessionId}`),
  { default: () => emptySessionDetail(sessionId) },
);

const { data: settingsData } = await useAsyncData<VoiceSettingsResponse>(
  'chat-speech-settings',
  () => api.request<VoiceSettingsResponse>('/settings'),
  { default: () => ({}) },
);

const sessionTitle = computed(() => sessionData.value?.title?.trim() || 'Занятие');

const stopWords = computed(() => normalizeStopWords(settingsData.value?.speech?.stopWords));
const savedSpeed = computed(() =>
  normalizeTtsSpeed(settingsData.value?.speech?.ttsSpeed, TTS_SPEED_DEFAULT),
);

useHead({
  title: computed(() => `${VOICE_TEXTS.title} · ${sessionTitle.value} · ${brandTitle.value}`),
});

/* ───────────────────────── голосовая сессия ───────────────────────── */

const settingsOpen = ref(false);
const speedDraft = ref(savedSpeed.value);
const speedError = ref<string | null>(null);

const {
  state,
  error,
  hint,
  level,
  statusText,
  tap,
  retry,
  dispose,
} = useVoiceSession({
  sessionId,
  stopWords,
  ttsSpeed: speedDraft,
  onNotice: (message) => {
    toast.add({
      title: message,
      icon: 'i-lucide-circle-alert',
      color: 'neutral',
    });
  },
});

function onOrbTap(): void {
  void tap();
}

function onRetry(): void {
  void retry();
}

/* ───────────────────────── скорость речи ───────────────────────── */

let speedTimer: ReturnType<typeof setTimeout> | null = null;
let speedRequestId = 0;

watch(savedSpeed, (value) => {
  // Если пользователь не двигает ползунок, держим его в синхроне с сервером.
  if (!speedTimer && speedDraft.value !== value) speedDraft.value = value;
});

function applyLocalSpeed(speed: number): void {
  const current = settingsData.value ?? {};
  settingsData.value = {
    ...current,
    speech: {
      ...(current.speech ?? {}),
      ttsSpeed: speed,
      stopWords: stopWords.value,
    },
  };
}

async function saveSpeed(speed: number): Promise<void> {
  speedTimer = null;
  const my = (speedRequestId += 1);
  speedError.value = null;
  try {
    const result = await api.request<VoiceSettingsResponse>('/settings', {
      method: 'PATCH',
      body: { speech: { ttsSpeed: speed } },
    });
    if (my !== speedRequestId) return;
    if (result?.speech) {
      settingsData.value = result;
      const next = normalizeTtsSpeed(result.speech.ttsSpeed, speed);
      if (!speedTimer) speedDraft.value = next;
    }
  } catch (e: any) {
    if (my !== speedRequestId) return;
    speedError.value = e?.data?.message || VOICE_TEXTS.exitError;
  }
}

function onSpeedChange(value: number | number[] | undefined): void {
  const raw = Array.isArray(value) ? value[0] : value;
  const next = normalizeTtsSpeed(Number(raw ?? TTS_SPEED_DEFAULT), TTS_SPEED_DEFAULT);
  speedDraft.value = next;
  speedError.value = null;
  applyLocalSpeed(next);
  if (speedTimer) clearTimeout(speedTimer);
  speedTimer = setTimeout(() => {
    void saveSpeed(next);
  }, 350);
}

/* ───────────────────────── стоп-слова и выход ───────────────────────── */

function onStopWordsSaved(saved: string[]): void {
  const current = settingsData.value ?? {};
  settingsData.value = {
    ...current,
    speech: {
      ...(current.speech ?? {}),
      ttsSpeed: savedSpeed.value,
      stopWords: saved,
    },
  };
  toast.add({
    title: VOICE_TEXTS.saved,
    icon: 'i-lucide-check',
    color: 'neutral',
  });
}

function exit(): void {
  // Несохранённое движение ползунка (в пределах задержки) досохраняем.
  if (speedTimer) {
    clearTimeout(speedTimer);
    speedTimer = null;
    void saveSpeed(speedDraft.value);
  }
  dispose();
  void navigateTo(`/chat/${sessionId}`);
}

type PageShortcuts = Record<string, { handler: () => void; usingInput?: boolean | string }>;

const pageShortcuts = computed<PageShortcuts>((): PageShortcuts => {
  // Открытую панель стоп-слов `Esc` закрывает сам (reka-ui) — страница молчит.
  if (settingsOpen.value) return {} as PageShortcuts;
  return {
    escape: { handler: () => exit() },
  };
});

defineShortcuts(pageShortcuts);

// Вход в режим сразу начинает слушать (решение владельца: «включаешь режим —
// тебя слушают»); нет доступа к микрофону — остаётся состояние ошибки с «Повторить».
onMounted(() => {
  void tap();
});

onBeforeUnmount(() => {
  if (speedTimer) clearTimeout(speedTimer);
  dispose();
});
</script>

<template>
  <div
    class="relative flex h-[100svh] w-full flex-col overflow-hidden px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-5"
  >
    <header class="flex shrink-0 items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="text-base font-medium text-highlighted">{{ VOICE_TEXTS.title }}</p>
        <p class="truncate text-sm text-muted">{{ sessionTitle }}</p>
      </div>
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        square
        icon="i-lucide-x"
        :aria-label="VOICE_TEXTS.exit"
        @click="exit"
      />
    </header>

    <main
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-2 py-4"
    >
      <VoiceOrb :state="state" :level="level" @tap="onOrbTap" />

      <div class="flex max-w-sm flex-col items-center gap-1 text-center">
        <div role="status" aria-live="polite" aria-atomic="true" class="space-y-1">
          <p class="text-base font-medium text-highlighted">{{ statusText }}</p>
          <p v-if="hint" class="text-sm text-muted">{{ hint }}</p>
        </div>

        <p v-if="state === 'error' && error" class="text-sm text-error" role="alert">
          {{ error }}
        </p>

        <UButton
          v-if="state === 'error'"
          class="mt-2"
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-rotate-ccw"
          @click="onRetry"
        >
          {{ VOICE_TEXTS.retry }}
        </UButton>
      </div>
    </main>

    <footer class="mx-auto w-full max-w-2xl shrink-0">
      <div class="surface-panel flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex items-baseline justify-between gap-2">
            <span class="text-sm text-muted">{{ VOICE_TEXTS.speedLabel }}</span>
            <span class="text-sm font-medium tabular-nums text-highlighted">
              {{ formatTtsSpeed(speedDraft) }}
            </span>
          </div>
          <USlider
            :model-value="speedDraft"
            :min="TTS_SPEED_MIN"
            :max="TTS_SPEED_MAX"
            :step="TTS_SPEED_STEP"
            :aria-label="VOICE_TEXTS.speedLabel"
            @update:model-value="onSpeedChange"
          />
        </div>

        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-sliders-horizontal"
          class="w-full shrink-0 sm:w-auto"
          @click="settingsOpen = true"
        >
          {{ VOICE_TEXTS.settings }}
        </UButton>
      </div>

      <p v-if="speedError" class="mt-2 text-sm text-error" role="alert">
        {{ speedError }}
      </p>
    </footer>

    <VoiceSettingsPanel
      v-model:open="settingsOpen"
      :stop-words="stopWords"
      @saved="onStopWordsSaved"
    />
  </div>
</template>
