<script setup lang="ts">
import { useBranding } from '~/composables/useBranding';

/**
 * app.vue — корень Nuxt-приложения.
 * Глобально грузит брендинг (GET /api/branding — публичный) и применяет
 * title/favicon через useHead (SSR-safe — приходит в HTML с сервера).
 * Роутинг и layout применяются автоматически (NuxtPage + NuxtLayout).
 *
 * `UApp` — обязательная обёртка Nuxt UI для тостов (`useToast`) и подсказок:
 * без неё очередь уведомлений некуда рисовать. Своей разметки она не добавляет
 * (провайдеры + телепорт), поэтому оболочка и отступы не меняются.
 * Сейчас тост один — «Добавлено в словарь» из читалки.
 *
 * `ThemeBackdrop` — слой фона из профиля вида (холст, узор, фото): `fixed`,
 * `pointer-events-none`, `aria-hidden`. Обёртка `isolate` нужна, чтобы `-z-10`
 * слоя не ушёл под фон `body` (один контекст наложения на всё приложение).
 * На чистых темах слой не рисует ничего — вид не меняется ни на пиксель.
 */
useBranding();
</script>

<template>
  <UApp>
    <div class="isolate">
      <ThemeBackdrop />
      <NuxtLayout>
        <NuxtPage />
      </NuxtLayout>
    </div>
  </UApp>
</template>
