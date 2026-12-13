<script setup lang="ts">
/**
 * «Лексика из занятия» — диалог предпросмотра слов и чанков из диалога.
 *
 * Тонкая обёртка над общим диалогом (`LexemesExtractionDialog`): сам предпросмотр,
 * сохранение по одному `POST /api/lexemes` и обработка ошибок модели живут там,
 * потому что тем же диалогом пользуется сочинение (`/essays/:id`). Здесь остаётся
 * только адрес источника — занятие.
 *
 * Зачем диалог, а не отдельный экран: слово надо проверить **на месте** — здесь
 * же видно, что это за фраза и в каком предложении она была. Поэтому диалог
 * открывается поверх занятия, а занятие из-под него не теряется.
 */
const open = defineModel<boolean>('open', { default: false });

const props = defineProps<{ sessionId: number }>();
</script>

<template>
  <LexemesExtractionDialog
    v-model:open="open"
    :endpoint="`/sessions/${props.sessionId}/lexeme-candidates`"
    title="Лексика из занятия"
    description="Слова и короткие выражения из диалога. Проверьте переводы и контекст — лишнее снимите галочкой."
    source="chat"
  />
</template>
