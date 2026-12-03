<script setup lang="ts">
import { chapterLabel, type ChapterRef } from '~/utils/reading';

/**
 * Оглавление книги: список глав с отметкой текущей.
 *
 * Один компонент на два места: на телефоне — внутри выезжающей панели
 * (`USlideover`), на десктопе — в селекте главы и в панели рядом с текстом.
 * Поэтому список не «сворачивается» и не зависит от ширины экрана.
 */
const props = defineProps<{
  chapters: ChapterRef[];
  current: number;
}>();

const emit = defineEmits<{ select: [index: number] }>();
</script>

<template>
  <ul class="space-y-0.5">
    <li v-for="chapter in props.chapters" :key="chapter.index">
      <UButton
        :color="chapter.index === props.current ? 'primary' : 'neutral'"
        :variant="chapter.index === props.current ? 'soft' : 'ghost'"
        :aria-current="chapter.index === props.current ? 'true' : undefined"
        size="lg"
        block
        class="justify-start text-left"
        @click="emit('select', chapter.index)"
      >
        <span class="truncate">{{ chapterLabel(chapter) }}</span>
      </UButton>
    </li>
  </ul>
</template>
