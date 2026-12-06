<script setup lang="ts">
/**
 * «Дашборд» → «План на сегодня»: три пункта, один из них настоящий.
 *
 * Планировщика (этап 8) пока нет, поэтому реальный пункт один — повторение
 * карточек, его счётчики приходят из `/api/cards/queue`. «Занятие» и «Сочинение»
 * остаются строками с бейджем «скоро»: без них блок выглядел бы пустым, а разделы
 * курса из макета никуда не делись (состав плана — вопрос этапа 8).
 *
 * Состояния пункта: `current` — делать сейчас (подложка акцента и бейдж «сейчас»),
 * `done` — сделано (галочка и зачёркнутый заголовок), `idle` — не начато.
 * Пустой день не схлопывает блок: пункт становится «Повторений нет».
 */
import { wordsLabel } from '~/utils/today';

/** Пункт плана: то, что видно в строке списка. */
interface PlanItem {
  title: string;
  meta: string;
  state: 'current' | 'done' | 'idle';
  /** Функции нет — строка помечена «скоро» и никуда не ведёт. */
  soon?: boolean;
}

const props = defineProps<{
  /** Карточек к повторению сейчас. */
  due: number;
  /** Новых карточек осталось на сегодня. */
  newRemaining: number;
  /** Первая загрузка счётчиков. */
  loading?: boolean;
}>();

/** Сколько всего слов к повторению на сегодня (повторение + новые). */
const total = computed(() => Math.max(0, props.due) + Math.max(0, props.newRemaining));

const items = computed<PlanItem[]>(() => {
  const parts: string[] = [];
  if (props.due > 0) parts.push(`${props.due} на повторение`);
  if (props.newRemaining > 0) parts.push(`${props.newRemaining} новых`);

  const review: PlanItem =
    total.value > 0
      ? {
          title: 'Повторение карточек',
          meta: parts.join(' · '),
          state: 'current',
        }
      : {
          title: 'Повторений нет',
          meta: 'все карточки на сегодня повторены',
          state: 'done',
        };

  return [
    review,
    { title: 'Занятие', meta: 'план занятий появится позже', state: 'idle', soon: true },
    { title: 'Сочинение', meta: 'разбор сочинений появится позже', state: 'idle', soon: true },
  ];
});

/** Подпись счётчика для заголовка списка (скринридер и e2e). */
const summary = computed(() =>
  total.value > 0 ? `Карточек к повторению: ${wordsLabel(total.value)}` : 'Повторений на сегодня нет',
);
</script>

<template>
  <!-- `shrink-0` — раздел не сжимается сам: высоту ему диктует список из трёх
       пунктов (цепочка высот главной, `today/Dashboard.vue`). В компактном
       режиме по высоте (`short`, ≤ 820px) отступы плотнее — как в макете
       `/preview` (`DESIGN.md` §5). -->
  <div class="shrink-0 border-b border-default px-4 py-3 sm:px-5 short:py-2">
    <div class="flex items-center justify-between gap-3">
      <h2 class="text-sm font-medium text-highlighted">План на сегодня</h2>

      <!-- Планировщика нет: кнопка на месте (как в макете), но выключена и
           честно говорит, что плана пока нет. -->
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        trailing-icon="i-lucide-arrow-right"
        disabled
        title="План появится позже"
        class="max-lg:min-h-9"
      >
        Весь план
      </UButton>
    </div>

    <div v-if="loading" class="mt-2 space-y-2" aria-hidden="true">
      <USkeleton v-for="i in 3" :key="i" class="h-10 rounded-lg" />
    </div>

    <ul v-else class="mt-2" :aria-label="summary">
      <li
        v-for="item in items"
        :key="item.title"
        class="flex items-center gap-3 rounded-lg px-2 py-2"
        :class="item.state === 'current' ? 'bg-primary-soft' : ''"
      >
        <span
          class="flex size-6 shrink-0 items-center justify-center rounded-full border"
          :class="
            item.state === 'done'
              ? 'border-transparent bg-success/15 text-success'
              : item.state === 'current'
                ? 'border-primary text-primary'
                : 'border-default text-muted'
          "
          aria-hidden="true"
        >
          <UIcon
            :name="
              item.state === 'done'
                ? 'i-lucide-check'
                : item.state === 'current'
                  ? 'i-lucide-play'
                  : 'i-lucide-circle'
            "
            class="size-3"
          />
        </span>

        <span class="min-w-0 flex-1">
          <span
            class="block truncate text-sm"
            :class="item.state === 'done' ? 'text-muted line-through' : 'text-highlighted'"
          >
            {{ item.title }}
          </span>
          <span class="block truncate text-xs text-muted">{{ item.meta }}</span>
        </span>

        <UBadge v-if="item.state === 'current'" color="primary" variant="subtle" size="sm">
          сейчас
        </UBadge>
        <UBadge v-else-if="item.soon" color="neutral" variant="subtle" size="sm">скоро</UBadge>
      </li>
    </ul>
  </div>
</template>
