<script setup lang="ts">
import type { ChatRole } from '~/utils/chat';
import type { SpeechOutputPhase } from '~/utils/speech';

/**
 * Одна реплика занятия.
 *
 * Ученик — справа, репетитор — слева: направление читается без подписи. Текст
 * репетитора рендерится `ChatMarkdown` (без `v-html`), ученика — как есть, с
 * сохранением переносов: он пишет обычный текст, а не разметку.
 *
 * Во время стрима в конце стоит мигающий курсор, а оборванный ответ помечен
 * явно («ответ оборвался»): частичный текст нельзя выдавать за готовый.
 *
 * Озвучка (задача 12.2, D24): у готового ответа репетитора есть кнопка
 * «Озвучить» 36×36 (`ChatSpeakButton`). Её состояние (`idle`/`loading`/`playing`)
 * и действие приходят со страницы — компонент сам ничего не запрашивает и не
 * играет. У ученика и во время стрима кнопки нет.
 */
const props = withDefaults(
  defineProps<{
    /** Кто говорит. */
    role: ChatRole;
    /** Текст реплики. */
    content: string;
    /** Ответ оборвался — текст неполный. */
    interrupted?: boolean;
    /** Реплика ещё печатается (стрим идёт). */
    streaming?: boolean;
    /** Показывать кнопку озвучки (готовый ответ репетитора). */
    speakable?: boolean;
    /** Состояние озвучки именно этой реплики. */
    speechState?: SpeechOutputPhase;
  }>(),
  { interrupted: false, streaming: false, speakable: false, speechState: 'idle' },
);

const emit = defineEmits<{ speak: [] }>();

const isUser = computed(() => props.role === 'user');
const canSpeak = computed(
  () => props.speakable && !props.streaming && Boolean(props.content.trim()),
);
const author = computed(() => {
  if (props.role === 'user') return 'Вы';
  if (props.role === 'system') return 'Система';
  return 'Репетитор';
});
</script>

<template>
  <article
    class="flex items-start gap-2"
    :class="isUser ? 'flex-row-reverse' : ''"
    :aria-label="`Сообщение (${author})`"
  >
    <span
      class="mt-1 flex size-8 shrink-0 items-center justify-center rounded-full"
      :class="isUser ? 'bg-primary-soft text-primary' : 'bg-elevated text-muted'"
      aria-hidden="true"
    >
      <UIcon :name="isUser ? 'i-lucide-user' : 'i-lucide-graduation-cap'" class="size-4" />
    </span>

    <div
      class="min-w-0 max-w-4/5 rounded-xl border border-default px-4 py-3 text-sm"
      :class="isUser ? 'bg-primary-soft' : 'bg-elevated'"
    >
      <p class="mb-1 text-sm text-muted">{{ author }}</p>

      <template v-if="isUser">
        <p class="whitespace-pre-wrap break-words">{{ content }}</p>
      </template>
      <ChatMarkdown v-else-if="content" :text="content" />
      <p v-else class="text-muted">…</p>

      <span
        v-if="streaming"
        class="ml-1 inline-block h-4 w-1 animate-pulse rounded-sm bg-primary align-text-bottom"
        aria-hidden="true"
      />

      <p v-if="interrupted" class="mt-2 flex items-center gap-1 text-sm text-warning">
        <UIcon name="i-lucide-scissors" class="size-3.5" aria-hidden="true" />
        Ответ оборвался — текст неполный
      </p>

      <div v-if="canSpeak" class="mt-2 flex justify-end">
        <ChatSpeakButton :state="speechState" @click="emit('speak')" />
      </div>
    </div>
  </article>
</template>
