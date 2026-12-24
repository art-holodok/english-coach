<script setup lang="ts">
import { useBranding } from '~/composables/useBranding';

/**
 * /exercises — заглушка раздела «Учебниковые упражнения» (D32, этап 10, шаг 10.1).
 *
 * Дневной набор на примитивах `mask`/`choice`/`typing`/`order` переехал в
 * «Карточки» четвёртым режимом повторения: по сути это интерактивный способ
 * повторять карточки, а не отдельный раздел. Здесь остаётся честная заготовка
 * под библиотеку учебниковых упражнений (Мёрфи, шаг 10.2): короткий текст о
 * том, что появится, и ссылка в «Карточки», где задания уже есть.
 *
 * Запросов к серверу страница не делает: `GET /api/exercises/daily` теперь
 * запрашивает режим «Упражнения» на `/cards`, поэтому ни загрузки, ни ошибки
 * сети тут нет.
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Бренд для заголовка вкладки — из `useBranding()` (не хардкодим: в проде он
 * настраивается `BRAND_TITLE`).
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Упражнения · ${brandTitle.value}`) });
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Название и описание раздела живут в шапке оболочки (подсказка у названия):
         в контенте остаётся только скрытый `h1` для структуры и скринридера. -->
    <h1 class="sr-only">Упражнения</h1>

    <UCard :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-pen-line" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">Учебниковые упражнения</p>
      <p class="mt-1 text-sm text-muted">
        Здесь появятся упражнения из учебников: текст упражнения разбирается на пропуски, а вы
        проходите их и получаете разбор. Раздел пока готовится.
      </p>
      <p class="mt-2 text-sm text-muted">
        Интерактивные задания из ваших слов уже есть — это четвёртый режим повторения
        «Упражнения» в «Карточках».
      </p>
      <UButton to="/cards" size="lg" class="mt-5" icon="i-lucide-layers">Открыть «Карточки»</UButton>
    </UCard>
  </div>
</template>
