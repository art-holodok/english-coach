<script setup lang="ts">
/**
 * ThemeBackdrop — фон страницы из профиля вида: холст с тонированием, узор или фото.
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
 * «Чистые темы» не рисуют ничего: режим `theme` даёт `null` во всех полях, так
 * что слой остаётся пустым и вид приложения не меняется ни на пиксель.
 */
const { backdrop } = useThemeProfile();
</script>

<template>
  <div aria-hidden="true" class="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
    <!-- База: холст с тонированием цветом фона (доля — `--page-bg-tint-mix`). -->
    <div v-if="backdrop.tintClass" class="absolute inset-0" :class="backdrop.tintClass" />

    <!-- Фото профиля. `object-cover` — без искажений и без горизонтального скролла;
         затемнение поверх — чтобы текст в шапке читался на пёстром снимке. -->
    <template v-if="backdrop.photoUrl">
      <img :src="backdrop.photoUrl" alt="" class="absolute inset-0 size-full object-cover" >
      <div class="absolute inset-0 bg-default/35" />
    </template>

    <!-- Узор: свой цвет из набора фона темы и своя прозрачность (`--pattern-opacity`). -->
    <div v-else-if="backdrop.patternClass" class="absolute inset-0" :class="backdrop.patternClass" />
  </div>
</template>
