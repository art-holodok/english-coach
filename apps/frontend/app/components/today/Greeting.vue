<script setup lang="ts">
/**
 * «Дашборд» → приветствие: одна строка с действиями (макет `/preview`).
 *
 * Панель, а не карточка: заголовок страницы (`h1`) и короткая сводка дня. Название
 * раздела не дублируем — его показывают шапка оболочки и рейл. Справа — два действия:
 * «Продолжить» (акцент, ведёт в последнее занятие или в занятия) и «Карточки»
 * (нейтральная, на телефоне скрыта — низкая строка не должна переноситься в три
 * ряда).
 *
 * Текст собирается на странице (`greeting`/`subtitle`): компонент не знает ни про
 * время суток, ни про счётчики — только раскладку.
 */
defineProps<{
  /** «Доброе утро, Alex» — час суток посчитан по серверному payload. */
  greeting: string;
  /** «24 слова к повторению, в плане — повторение карточек». */
  subtitle: string;
  /** Куда ведёт «Продолжить»: последнее занятие или `/chat`. */
  continueTo: string;
}>();
</script>

<template>
  <section class="surface-panel shrink-0 px-4 py-3.5 sm:px-5 short:py-2.5">
    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <!-- `grow` — колонка текста занимает свободное место строки, а не жмётся по
           содержимому. Вид не меняется (текст выровнен по левому краю, кнопки
           остаются справа), но ширина блока перестаёт зависеть от длины текста:
           «3 слова к повторению…» и «24 слова к повторению…» дают одну и ту же
           геометрию. Это нужно визуальному эталону (`design-visual.spec.ts`):
           он закрывает маской `h1` и строку под ним, а маска — это рамка блока;
           при ширине по содержимому рамка «плыла» вместе со счётчиком слов и
           пиксели у её правого края расходились при неизменном виде. Без
           изменения `flex-basis` (`grow`, а не `flex-1`): перенос кнопок на
           узком экране (`flex-wrap`) остаётся прежним. -->
      <div class="min-w-0 grow">
        <h1 class="text-xl font-semibold tracking-tight text-highlighted short:text-lg">
          {{ greeting }}
        </h1>
        <p class="mt-1 text-sm text-muted short:hidden">{{ subtitle }}</p>
      </div>

      <div class="flex items-center gap-2">
        <UButton :to="continueTo" icon="i-lucide-play" class="max-lg:min-h-9">Продолжить</UButton>
        <UButton
          to="/cards"
          icon="i-lucide-layers"
          color="neutral"
          variant="outline"
          class="max-sm:hidden max-lg:min-h-9"
        >
          Карточки
        </UButton>
      </div>
    </div>
  </section>
</template>
