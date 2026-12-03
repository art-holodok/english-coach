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
 */
useBranding();
</script>

<template>
  <UApp>
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
