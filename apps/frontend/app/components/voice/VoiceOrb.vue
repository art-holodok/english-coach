<script setup lang="ts">
import {
  VOICE_ORB_LABELS,
  VOICE_STATE_CAPTIONS,
  type VoiceState,
} from '~/utils/speech';

/**
 * Круг голосового режима (задача 12.3, D24).
 *
 * Один большой круг ≈45% меньшей стороны окна (max 320px) — кнопка
 * (`role="button"` у `<button>`) с доступным именем по состоянию. Внутри —
 * иконка состояния и при `prefers-reduced-motion` текстовая подпись
 * («Покой» / «Слушаю» / «Думаю» / «Говорю» / «Ошибка»), чтобы статичный круг
 * читался без движения.
 *
 * Анимация — только CSS и одна переменная `--orb-level` (0..1, амплитуда
 * микрофона/озвучки из `useVoiceSession`): покой — медленное «дыхание»,
 * слушаю/говорю — пульсация и расходящиеся кольца, думаю — вращение дуги,
 * ошибка — красный контур. Тяжёлых библиотек и Canvas нет: слои — три
 * абсолютных круга и иконка Lucide. При `prefers-reduced-motion: reduce`
 * анимации выключаются, кольца скрываются, остаются статичный контур и
 * подпись. Цвета — только токены/роли (`primary`, `error`, `text-highlighted`).
 */
const props = withDefaults(
  defineProps<{
    state?: VoiceState;
    /** Уровень звука 0..1 (амплитуда микрофона/озвучки). */
    level?: number;
    disabled?: boolean;
    /** `lg` — полноэкранный круг (45vmin ≤ 320px), `sm` — компактный для панели в чате (80px). */
    size?: 'lg' | 'sm';
  }>(),
  { state: 'idle', level: 0, disabled: false, size: 'lg' },
);

const emit = defineEmits<{ tap: [] }>();

/** `transcribing` визуально — те же «волны», что и `thinking`. */
const visualState = computed<'idle' | 'listening' | 'thinking' | 'speaking' | 'error'>(() => {
  if (props.state === 'transcribing') return 'thinking';
  return props.state;
});

const label = computed(() => VOICE_ORB_LABELS[props.state] ?? VOICE_ORB_LABELS.idle);
const caption = computed(() => VOICE_STATE_CAPTIONS[props.state] ?? VOICE_STATE_CAPTIONS.idle);

const icon = computed(() => {
  switch (visualState.value) {
    case 'listening':
      return 'i-lucide-audio-lines';
    case 'thinking':
      return 'i-lucide-loader-circle';
    case 'speaking':
      return 'i-lucide-volume-2';
    case 'error':
      return 'i-lucide-circle-alert';
    case 'idle':
    default:
      return 'i-lucide-mic';
  }
});

const isError = computed(() => visualState.value === 'error');
const clampedLevel = computed(() => {
  const value = Number(props.level);
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
});

const sizeClass = computed(() =>
  props.size === 'sm'
    ? 'size-20 max-h-20 max-w-20'
    : 'w-[45vmin] max-h-[320px] max-w-[320px]',
);
const iconClass = computed(() => (props.size === 'sm' ? 'size-6' : 'size-8 sm:size-10'));
const captionClass = computed(() => (props.size === 'sm' ? 'text-xs' : 'text-sm'));
</script>

<template>
  <button
    type="button"
    class="voice-orb group relative flex aspect-square min-h-16 min-w-16 shrink-0 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-default disabled:opacity-50"
    :class="[
      sizeClass,
      isError
        ? 'border-error bg-elevated text-error'
        : 'border-primary bg-primary-soft text-primary',
    ]"
    :data-state="visualState"
    :data-size="size"
    :aria-label="label"
    :disabled="disabled"
    :style="{ '--orb-level': String(clampedLevel) }"
    @click="emit('tap')"
  >
    <!-- Расходящиеся кольца: слушаю/говорю -->
    <span class="orb-ring orb-ring-one" aria-hidden="true" />
    <span class="orb-ring orb-ring-two" aria-hidden="true" />

    <!-- Внешний контур состояния: дыхание / пульсация / вращение / красный -->
    <span class="orb-halo" aria-hidden="true" />

    <!-- Ядро: иконка и (при reduced motion) текстовая подпись -->
    <span
      class="orb-core relative flex flex-col items-center justify-center gap-1 rounded-full text-center"
      :class="isError ? 'text-highlighted' : 'text-highlighted'"
    >
      <UIcon
        :name="icon"
        :class="[iconClass, visualState === 'thinking' ? 'motion-reduce:animate-none animate-spin' : '']"
        aria-hidden="true"
      />
      <span
        class="hidden px-2 font-medium text-highlighted motion-reduce:block"
        :class="captionClass"
      >
        {{ caption }}
      </span>
    </span>
  </button>
</template>

<style scoped>
.voice-orb {
  isolation: isolate;
}

.orb-ring,
.orb-halo {
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
}

.orb-ring {
  border: 2px solid currentColor;
  opacity: 0;
}

.orb-halo {
  border: 2px solid currentColor;
  opacity: 0.35;
}

.orb-core {
  transform: scale(calc(1 + 0.08 * var(--orb-level, 0)));
  transition: transform 80ms linear;
}

/* Покой — медленное «дыхание». */
.voice-orb[data-state='idle'] .orb-halo {
  animation: orb-breathe 4s ease-in-out infinite;
}

/* Слушаю — пульсация от амплитуды микрофона и кольца. */
.voice-orb[data-state='listening'] .orb-halo {
  opacity: 0.55;
  animation: orb-pulse 1.6s ease-out infinite;
}

.voice-orb[data-state='listening'] .orb-ring-one {
  animation: orb-ring 1.8s ease-out infinite;
}

.voice-orb[data-state='listening'] .orb-ring-two {
  animation: orb-ring 1.8s ease-out 0.9s infinite;
}

/* Думаю — вращающаяся дуга. */
.voice-orb[data-state='thinking'] .orb-halo {
  opacity: 1;
  border-color: transparent;
  border-top-color: currentColor;
  border-right-color: currentColor;
  animation: orb-spin 1.1s linear infinite;
}

/* Говорю — кольца и пульсация от амплитуды озвучки. */
.voice-orb[data-state='speaking'] .orb-halo {
  opacity: 0.6;
  animation: orb-pulse 1.1s ease-out infinite;
}

.voice-orb[data-state='speaking'] .orb-ring-one {
  animation: orb-ring 1.3s ease-out infinite;
}

.voice-orb[data-state='speaking'] .orb-ring-two {
  animation: orb-ring 1.3s ease-out 0.65s infinite;
}

/* Ошибка — красный контур без движения. */
.voice-orb[data-state='error'] .orb-halo {
  opacity: 1;
}

@keyframes orb-breathe {
  0%,
  100% {
    transform: scale(1);
    opacity: 0.28;
  }
  50% {
    transform: scale(1.06);
    opacity: 0.5;
  }
}

@keyframes orb-pulse {
  0%,
  100% {
    transform: scale(1);
    opacity: 0.55;
  }
  50% {
    transform: scale(calc(1.02 + 0.05 * var(--orb-level, 0)));
    opacity: 0.75;
  }
}

@keyframes orb-ring {
  0% {
    transform: scale(1);
    opacity: 0.45;
  }
  100% {
    transform: scale(1.22);
    opacity: 0;
  }
}

@keyframes orb-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

/* Меньше движения: статичные состояния, кольца скрыты, подпись видна. */
@media (prefers-reduced-motion: reduce) {
  .voice-orb .orb-halo {
    animation: none !important;
    transform: none !important;
    border-color: currentColor !important;
    opacity: 0.55 !important;
  }

  .voice-orb .orb-ring {
    display: none;
  }

  .voice-orb .orb-core {
    transform: none !important;
    transition: none !important;
  }
}
</style>
