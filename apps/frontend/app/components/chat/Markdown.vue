<script setup lang="ts">
import { parseMarkdown, type MdBlock } from '~/utils/markdown';

/**
 * Ответ репетитора в разметке-минимуме.
 *
 * Разбор — в `utils/markdown.ts`: он возвращает структуру, а не HTML, поэтому
 * здесь нет `v-html`: текст модели рендерится обычной интерполяцией и
 * экранируется Vue. `<script>` из ответа покажется текстом, а не выполнится.
 */
const props = defineProps<{
  /** Текст сообщения (markdown-минимум). */
  text: string;
}>();

const blocks = computed<MdBlock[]>(() => parseMarkdown(props.text));
</script>

<template>
  <div class="space-y-2 break-words">
    <template v-for="(block, index) in blocks" :key="index">
      <p v-if="block.type === 'paragraph'" class="whitespace-pre-wrap">
        <template v-for="(span, spanIndex) in block.spans" :key="spanIndex">
          <strong v-if="span.type === 'strong'" class="font-semibold text-highlighted">{{ span.text }}</strong>
          <em v-else-if="span.type === 'em'" class="italic">{{ span.text }}</em>
          <code
            v-else-if="span.type === 'code'"
            class="rounded bg-elevated px-1 py-0.5 font-mono text-xs"
          >{{ span.text }}</code>
          <template v-else>{{ span.text }}</template>
        </template>
      </p>

      <ol v-else-if="block.type === 'list' && block.ordered" class="list-inside list-decimal space-y-1 pl-1">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex">
          <template v-for="(span, spanIndex) in item" :key="spanIndex">
            <strong v-if="span.type === 'strong'" class="font-semibold text-highlighted">{{ span.text }}</strong>
            <em v-else-if="span.type === 'em'" class="italic">{{ span.text }}</em>
            <code
              v-else-if="span.type === 'code'"
              class="rounded bg-elevated px-1 py-0.5 font-mono text-xs"
            >{{ span.text }}</code>
            <template v-else>{{ span.text }}</template>
          </template>
        </li>
      </ol>

      <ul v-else-if="block.type === 'list'" class="list-inside list-disc space-y-1 pl-1">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex">
          <template v-for="(span, spanIndex) in item" :key="spanIndex">
            <strong v-if="span.type === 'strong'" class="font-semibold text-highlighted">{{ span.text }}</strong>
            <em v-else-if="span.type === 'em'" class="italic">{{ span.text }}</em>
            <code
              v-else-if="span.type === 'code'"
              class="rounded bg-elevated px-1 py-0.5 font-mono text-xs"
            >{{ span.text }}</code>
            <template v-else>{{ span.text }}</template>
          </template>
        </li>
      </ul>

      <pre
        v-else-if="block.type === 'code'"
        class="overflow-x-auto rounded-lg bg-elevated p-3 font-mono text-xs whitespace-pre"
      >{{ block.text }}</pre>
    </template>
  </div>
</template>
