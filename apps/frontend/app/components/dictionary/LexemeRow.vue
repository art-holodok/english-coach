<script setup lang="ts">
import { formatDate } from '~/utils/datetime';
import { lexemeSourceLabel } from '~/utils/dictionary';
import type { Lexeme } from '~/utils/lexemes';

/**
 * Строка словаря — новый элемент дизайн-системы (витрина `/design`).
 *
 * Один взгляд на строку: слово (крупно), перевод, начало контекста, источник,
 * статус и дата следующего повторения. Клик по строке раскрывает деталь
 * (`LexemeDetail`) прямо под строкой: на телефоне это единственный способ
 * показать подробности без горизонтального скролла, на `lg+` тот же раскрытый
 * вид остаётся читаемым в одну колонку.
 *
 * Строка целиком — кнопка (`<button>`), а не `div` с `@click`: она попадает в
 * Tab-порядок, `Enter`/`Space` её открывают, у неё есть `aria-expanded`.
 * Действия (изменить/удалить) живут в детали и не вложены в кнопку — вложенные
 * кнопки ломают и семантику, и клавиатуру. Своего `aria-label` у кнопки нет
 * намеренно: доступное имя собирается из видимого текста строки (слово, статус,
 * перевод, контекст), а расхождение видимой подписи и `aria-label` — нарушение
 * WCAG 2.5.3, на котором падает axe (`DESIGN.md` §6).
 *
 * Только токены и семантические классы (`DESIGN.md` §2–5): цвета статуса —
 * роли (`info`/`warning`/`success`), текст — `text-highlighted`/`text-muted`,
 * границы — `border-default`.
 */
const props = withDefaults(
  defineProps<{
    lexeme: Lexeme;
    /** Раскрыта ли деталь. */
    open?: boolean;
    /** Подсветка «это слово уже было» после повторного добавления. */
    duplicate?: boolean;
  }>(),
  { open: false, duplicate: false },
);

const emit = defineEmits<{
  toggle: [id: number];
  edit: [lexeme: Lexeme];
  remove: [lexeme: Lexeme];
}>();

const nextDue = computed(() =>
  props.lexeme.progress.nextDueAt ? formatDate(props.lexeme.progress.nextDueAt) : null,
);

const hasTranslation = computed(() => Boolean(props.lexeme.translation?.trim()));
</script>

<template>
  <li class="rounded-xl border border-default bg-default">
    <button
      type="button"
      class="flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-elevated/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:px-4"
      :aria-expanded="open"
      @click="emit('toggle', lexeme.id)"
    >
      <span class="min-w-0 flex-1 space-y-1">
        <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class="text-base font-medium break-words text-highlighted">{{ lexeme.text }}</span>
          <DictionaryStatusBadge :status="lexeme.status" />
        </span>

        <span v-if="hasTranslation" class="block text-sm break-words text-default">
          {{ lexeme.translation }}
        </span>
        <span v-else class="block text-sm text-muted">Перевода нет — добавьте в словаре</span>

        <span v-if="lexeme.context" class="line-clamp-1 block text-sm text-muted">
          «{{ lexeme.context }}»
        </span>

        <span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span class="inline-flex min-w-0 items-center gap-1">
            <UIcon
              :name="lexeme.source === 'manual' ? 'i-lucide-pen-line' : 'i-lucide-book-open'"
              class="size-3.5 shrink-0"
              aria-hidden="true"
            />
            <span class="truncate">{{ lexemeSourceLabel(lexeme) }}</span>
          </span>
          <span v-if="nextDue" class="inline-flex items-center gap-1">
            <UIcon name="i-lucide-calendar-clock" class="size-3.5 shrink-0" aria-hidden="true" />
            {{ nextDue }}
          </span>
        </span>
      </span>

      <UIcon
        name="i-lucide-chevron-down"
        class="mt-1 size-4 shrink-0 text-muted transition-transform"
        :class="open ? 'rotate-180' : ''"
        aria-hidden="true"
      />
    </button>

    <DictionaryLexemeDetail
      v-if="open"
      :lexeme="lexeme"
      :duplicate="duplicate"
      @edit="emit('edit', $event)"
      @remove="emit('remove', $event)"
    />
  </li>
</template>
