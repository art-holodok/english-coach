<script setup lang="ts">
/**
 * «Слова из сочинения» — диалог предпросмотра лексики.
 *
 * Тонкая обёртка над общим диалогом (`LexemesExtractionDialog`): сам предпросмотр,
 * правка переводов, сохранение по одному `POST /api/lexemes` и обработка ошибок
 * модели живут там — тем же диалогом пользуется занятие. Различается только
 * ручка (`POST /api/essays/:id/lexeme-candidates`) и слова вокруг: контекст
 * кандидата — реальное предложение из сочинения, а не из диалога.
 *
 * Кнопка на экране открывает диалог только у сочинения с текстом: на пустом
 * тексте модель нечего разбирать (сервер ответит `emptyReason: 'no_messages'`).
 * `Esc` закрывает диалог (reka-ui), пока не идёт сохранение.
 */
const open = defineModel<boolean>('open', { default: false });

const props = defineProps<{ essayId: number }>();
</script>

<template>
  <LexemesExtractionDialog
    v-model:open="open"
    :endpoint="`/essays/${props.essayId}/lexeme-candidates`"
    title="Слова из сочинения"
    description="Слова и короткие выражения из вашего текста. Проверьте переводы и контекст — лишнее снимите галочкой."
    source="essay"
  />
</template>
