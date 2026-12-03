<script setup lang="ts">
import {
  LEXEME_STATUS_COLORS,
  LEXEME_STATUS_ICONS,
  LEXEME_STATUS_LABELS,
} from '~/utils/dictionary';
import type { LexemeStatus } from '~/utils/lexemes';

/**
 * Бейдж статуса слова: «Новое» / «В повторении» / «Освоено».
 *
 * Презентационный: статус приходит с сервера (`progress.status` — он считается
 * из карточек), клиент его не выводит сам. Цвет — роль (`info`/`warning`/
 * `success`), а не акцент экрана (`DESIGN.md` §2): это смысловая подсказка, а
 * единственный `primary` принадлежит главному действию страницы.
 *
 * Тот же компонент используется в строке словаря и на витрине `/design`.
 */
withDefaults(
  defineProps<{
    status: LexemeStatus;
    /** Показывать ли иконку (в узкой строке на телефоне хватает точки цвета). */
    icon?: boolean;
    size?: 'sm' | 'md';
  }>(),
  { icon: true, size: 'sm' },
);
</script>

<template>
  <UBadge
    :color="LEXEME_STATUS_COLORS[status]"
    :icon="icon ? LEXEME_STATUS_ICONS[status] : undefined"
    :size="size"
    variant="soft"
  >
    {{ LEXEME_STATUS_LABELS[status] }}
  </UBadge>
</template>
