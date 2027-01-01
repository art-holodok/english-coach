<script setup lang="ts">
/**
 * ThemeBackdrop — фон страницы из профиля вида: тонированный холст и узор палитры.
 *
 * Почему отдельный слой, а не классы на `<html>`: `.page-bg-tint` и `pattern-*`
 * красят фон **самого элемента**, а `<html>` перекрыт непрозрачным `body`;
 * `.pattern` вдобавок задаёт `opacity` — на корне документа это сделало бы
 * полупрозрачной всю страницу. Поэтому на корне живут только классы
 * поверхностей/акцента/шрифта и числовые переменные (`plugins/theme-profile.ts`),
 * а слой фона рисуется здесь.
 *
 * Правила слоя (критерий задачи): `fixed inset-0` — не участвует в потоке и не
 * создаёт горизонтального скролла; `pointer-events-none` — клики не перехватывает;
 * `aria-hidden` — для скринридера это декорация; `-z-10` в изолирующей обёртке
 * `app.vue` — под контентом, но над фоном `body`.
 *
 * «Чистые темы» не рисуют ничего: у чистой палитры нет ни тонировки, ни узора
 * по умолчанию, так что слой остаётся пустым и вид приложения не меняется.
 */
const { backdrop } = useThemeProfile();
</script>

<template>
  <div aria-hidden="true" class="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
    <!-- База: холст с тонированием цветом палитры (доля — `--page-bg-tint-mix`). -->
    <div v-if="backdrop.tintClass" class="absolute inset-0" :class="backdrop.tintClass" />

    <!-- Узор: цвет из палитры (у `clean` — из акцента) и фиксированная прозрачность
         (`--pattern-opacity`). -->
    <div v-if="backdrop.patternClass" class="absolute inset-0" :class="backdrop.patternClass" />
  </div>
</template>
