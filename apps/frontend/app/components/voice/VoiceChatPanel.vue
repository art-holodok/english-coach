<script setup lang="ts">
import { VOICE_TEXTS, type VoiceState } from '~/utils/speech';

/**
 * Голосовая панель вида «С чатом» (задача 12.3, D24): показывается на
 * `/chat/:id` вместо композера, лента сообщений остаётся видимой.
 *
 * Слева — мини-круг `VoiceOrb` (`size="sm"`, 80px) с той же анимацией
 * состояний; рядом — строка статуса `aria-live` с теми же текстами, что на
 * `/voice/:id` (`statusText` из `useVoiceSession`), подсказка, ошибка и
 * «Повторить» в состоянии ошибки. Справа — «Настройки голоса» (стоп-слова,
 * `VoiceSettingsPanel`) и крестик выхода (как на `/voice/:id`). Цикл и
 * распознавание — снаружи (страница + `useVoiceSession`), панель только
 * показывает состояние и пробрасывает действия.
 */
defineProps<{
  state: VoiceState;
  level: number;
  statusText: string;
  hint?: string | null;
  error?: string | null;
}>();

const emit = defineEmits<{
  tap: [];
  retry: [];
  settings: [];
  exit: [];
}>();
</script>

<template>
  <div
    role="region"
    :aria-label="VOICE_TEXTS.title"
    class="surface-fill rounded-xl border border-default p-2.5 shadow-sm"
  >
    <div class="flex items-center gap-3">
      <VoiceOrb :state="state" :level="level" size="sm" @tap="emit('tap')" />

      <div class="min-w-0 flex-1">
        <div role="status" aria-live="polite" aria-atomic="true" class="space-y-0.5">
          <p class="text-sm font-medium text-highlighted">{{ statusText }}</p>
          <p v-if="hint" class="text-xs text-muted">{{ hint }}</p>
        </div>

        <p v-if="state === 'error' && error" class="text-xs text-error" role="alert">
          {{ error }}
        </p>

        <UButton
          v-if="state === 'error'"
          class="mt-1.5"
          color="neutral"
          variant="outline"
          size="md"
          icon="i-lucide-rotate-ccw"
          @click="emit('retry')"
        >
          {{ VOICE_TEXTS.retry }}
        </UButton>
      </div>

      <div class="flex shrink-0 items-center gap-1 self-start sm:self-center">
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-sliders-horizontal"
          :aria-label="VOICE_TEXTS.settings"
          @click="emit('settings')"
        >
          <span class="hidden md:inline">{{ VOICE_TEXTS.settings }}</span>
        </UButton>
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          square
          icon="i-lucide-x"
          :aria-label="VOICE_TEXTS.exit"
          @click="emit('exit')"
        />
      </div>
    </div>
  </div>
</template>
