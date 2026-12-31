import { Injectable } from '@nestjs/common';
import type { LlmMessage } from '../llm/llm.types';
import type { LearnerProfile } from '../profile/profile.service';
import type { FocusTopic } from '../errors/progress.service';
import { planGoalLine, type PlannerPlan } from '../planner/planner.plan';
import type { SessionMessageEntity } from './entities/session-message.entity';

/**
 * Сколько последних сообщений уходит в модель.
 *
 * Обрезка по количеству, а не по токенам: считать токены на клиенте/сервере
 * бессмысленно (провайдер считает по-своему), а лимит запроса страхует
 * `llm_gateway` (`max_tokens` + дневной лимит).
 */
export const HISTORY_WINDOW = 20;

/** Сколько новых слов разрешено вводить за одно сообщение (правило из промпта). */
export const MAX_NEW_WORDS = 5;

/** Часовой пояс для дат в промпте — как на экранах (`utils/datetime.ts`). */
const TIME_ZONE = 'Europe/Moscow';

/** Профиль, каким он нужен промпту (подмножество `LearnerProfile`). */
export type PromptProfile = Pick<LearnerProfile, 'level' | 'goals' | 'errors' | 'method'>;

/** Занятие, каким оно нужно промпту. */
export interface PromptSession {
  /** Заголовок занятия (из первого сообщения). */
  title: string;
  /** Резюме занятия, если уже есть (пишется позже, в v1 обычно `null`). */
  summary: string | null;
}

/**
 * «Темы в фокусе» для промпта (D29): максимум две, только код и русская подпись.
 *
 * Приходят из `GET /api/progress/focus` (то же правило, что на экране прогресса),
 * но без чисел: модели нужнее «на что смотреть», а не статистика.
 */
export type PromptFocus = Pick<FocusTopic, 'code' | 'labelRu'>;

/**
 * Темы последнего сценария конструктора (D32, этап 10.3) для промпта.
 *
 * Название, описание методики и до пяти чанков с переводом — репетитор может
 * обсудить их в занятии. Сценариев нет — `undefined`/`null`, секции нет.
 */
export interface PromptScenarioTheme {
  title: string;
  description: string;
  chunks?: Array<{ text: string; translation: string | null }>;
}

/**
 * Переключатели промпта.
 *
 * `coaching = false` — «Свободный разговор»: блока фокуса и правил коррекции в
 * промпте **нет совсем** (не «мягче», а нет), поэтому репетитор не даёт
 * замечаний из статистики (D29).
 */
export interface PromptOptions {
  /** Темы в фокусе (≤2); пусто — блок не добавляется. */
  focus?: PromptFocus[];
  /**
   * Анкета «зачем вы учите язык» (этап 8.2) — из неё берётся **одна** строка о
   * цели ученика. `kind: null` (анкета не заполнена) — строки нет совсем.
   *
   * Почему одна строка: репетитору нужно знать, к чему ученик идёт (режим,
   * срок, что важнее), чтобы подбирать тон и упражнения, но анкета — не тема
   * занятия. Фокус-темы из ошибок и поведение `coaching` это не меняет.
   */
  plan?: PlannerPlan | null;
  /**
   * Темы последнего сценария конструктора (10.3): название, описание и чанки.
   * Секция добавляется всегда (это контекст для обсуждения, а не замечания).
   */
  scenario?: PromptScenarioTheme | null;
}

/** Дата в промпте: детерминированно, без зависимости от таймзоны сервера. */
function formatPromptDate(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: TIME_ZONE,
  }).format(date);
}

/**
 * Системный промпт репетитора и окно истории.
 *
 * Одно место, где собирается запрос к модели: состав легко поменять, а тело
 * промпта **не логируется** (free-модели могут логировать запросы, поэтому текст
 * промпта не пишем даже на `info`; `llm_gateway` пишет только model/purpose/
 * tokens/ms).
 *
 * В промпт уходят: роль, текущий уровень (без истории уровней целиком — она
 * нужна экрану, а не модели), цели, одна строка о цели из анкеты «зачем вы учите
 * язык» (этап 8.2; только при заполненной анкете), частые ошибки с примерами,
 * методика, резюме занятия и — только в режиме «Разбор» — до двух «тем в фокусе»
 * с правилами мягкой коррекции (D29). Личных заметок владельца здесь нет и быть
 * не может (`docs/tutor/30-ai-and-agents.md`).
 *
 * Состав промпта (сколько реплик, какие блоки, коды фокуса) пишется в `debug`-лог
 * вызывающим кодом — но **без текстов**: ни реплик ученика, ни ответов модели.
 */
@Injectable()
export class PromptService {
  /**
   * Полный запрос: системная часть + окно истории.
   *
   * `history` — сообщения занятия в порядке возрастания `id` (уже включая
   * только что сохранённую реплику ученика).
   */
  build(
    profile: PromptProfile,
    session: PromptSession,
    history: SessionMessageEntity[],
    options: PromptOptions = {},
  ): LlmMessage[] {
    return [
      { role: 'system', content: this.systemPrompt(profile, session, options) },
      ...this.window(history),
    ];
  }

  /** Системная часть: роль, профиль ученика, правила занятия, фокус. */
  systemPrompt(
    profile: PromptProfile,
    session: PromptSession,
    options: PromptOptions = {},
  ): string {
    const lines: string[] = [
      'Ты — терпеливый репетитор английского языка. Ученик — взрослый русскоязычный,',
      'занимается один на один, чтобы свободнее говорить и меньше ошибаться.',
      '',
      'Как вести занятие:',
      '- объяснения и разбор — по-русски, примеры и упражнения — по-английски;',
      '- отвечай коротко и по делу: 3–8 предложений, если не просят подробнее;',
      '- если в реплике ученика есть ошибка — коротко покажи исправленный вариант',
      '  (без лекций); правило — одной строкой и только когда это уместно; не',
      '  переписывай весь ответ ученика;',
      '- задавай один вопрос в конце, чтобы разговор продолжался;',
      `- не больше ${MAX_NEW_WORDS} новых слов и выражений за одно сообщение;`,
      '- не выдумывай прогресс: не говори «ты уже освоил», если этого не было в',
      '  разговоре; не приписывай ученику слов и оценок, которых он не говорил;',
      '- не обещай домашки и не ссылайся на материалы, которых нет в диалоге.',
      '',
      'Профиль ученика:',
    ];

    if (profile.level) {
      lines.push(`- Уровень: ${profile.level} (начальная оценка, дальше уточняется по ходу занятий).`);
    } else {
      lines.push('- Уровень: не указан — подстраивайся под речь ученика.');
    }

    if (profile.goals.length > 0) {
      lines.push(`- Цели: ${profile.goals.join('; ')}.`);
    } else {
      lines.push('- Цели: не указаны.');
    }

    // Цель из анкеты «зачем вы учите язык» — одной строкой и только если анкета
    // заполнена (`kind: null` — строки нет: репетитор ведёт занятие, как раньше).
    const planLine = planGoalLine(options.plan);
    if (planLine) lines.push(`- ${planLine}`);

    if (profile.errors.length > 0) {
      const errors = profile.errors
        .map((error) => {
          const when = formatPromptDate(error.lastSeen);
          // Тема без примера — нормальный случай: без «пример: «»», иначе модель
          // получает подсказку о пустой фразе. С примером — как раньше.
          const note = when ? ` (замечено ${when})` : '';
          return error.example
            ? `  • ${error.kind} — пример: «${error.example}»${note}`
            : `  • ${error.kind}${note}`;
        })
        .join('\n');
      lines.push('- Частые ошибки (обращай на них внимание, но не перечисляй все сразу):');
      lines.push(errors);
    } else {
      lines.push('- Частые ошибки: пока не отмечены.');
    }

    if (profile.method.notes) {
      lines.push(`- Методика, которой придерживается ученик: ${profile.method.notes}`);
    }

    // «Темы в фокусе» и правила мягкой коррекции (D29). Блок появляется только
    // в режиме «Разбор» и только когда есть что разбирать: в свободном разговоре
    // его нет совсем.
    const focus = (options.focus ?? [])
      .filter((topic) => topic?.code && topic?.labelRu)
      .slice(0, 2);

    if (focus.length > 0) {
      lines.push('', 'Темы в фокусе (эти ошибки у ученика повторяются):');
      for (const topic of focus) {
        lines.push(`- ${topic.labelRu} (${topic.code})`);
      }
      lines.push(
        '',
        'Как мягко поправлять:',
        '- если ученик повторяет ошибку из этих тем — один раз переформулируй его',
        '  фразу правильно в контексте (recast), без лекций и без перечисления правил;',
        '- явно (с разбором) укажи не больше одного раза за занятие и только если',
        '  ошибка повторилась 2+ раза; после явного замечания предложи 3 короткие',
        '  фразы на отработку;',
        '- не начинай занятие с замечаний и не возвращайся к теме, если ученик её не',
        '  касался; не называй темы «слабыми местами» и не пугай статистикой.',
      );
    }

    if (session.summary) {
      lines.push('', `Резюме прошлых занятий: ${session.summary}`);
    }

    // Темы последнего сценария конструктора (10.3): что ученик недавно собирал
    // и какие чанки отмечал — можно обсудить в занятии. Это контекст, а не
    // замечания, поэтому секция не зависит от `coaching`.
    const scenario = options.scenario;
    if (scenario?.title) {
      const summary = scenario.description ? ` — ${scenario.description}` : '';
      lines.push('', 'Темы недавнего упражнения-сценария (можно обсудить в занятии):');
      lines.push(`- Сценарий: ${scenario.title}${summary}`);
      for (const chunk of (scenario.chunks ?? []).slice(0, 5)) {
        if (!chunk?.text) continue;
        lines.push(`- Чанк: ${chunk.text}${chunk.translation ? ` (${chunk.translation})` : ''}`);
      }
    }

    if (session.title) {
      lines.push('', `Тема занятия (по первой реплике ученика): ${session.title}`);
    }

    return lines.join('\n');
  }

  /**
   * Окно истории: последние `HISTORY_WINDOW` сообщений.
   *
   * Если первое сообщение занятия не попало в окно — оно добавляется первым:
   * в нём обычно сформулирована тема, и без него модель теряет контекст
   * («о чём вообще занятие»).
   */
  window(history: SessionMessageEntity[]): LlmMessage[] {
    const dialog = history.filter(
      (message) => message.role === 'user' || message.role === 'assistant',
    );
    if (dialog.length === 0) return [];

    const tail = dialog.slice(Math.max(0, dialog.length - HISTORY_WINDOW));
    const first = dialog[0];
    const selected =
      tail[0] === first || tail.some((message) => message.id === first.id)
        ? tail
        : [first, ...tail];

    return selected.map((message) => ({
      role: message.role as 'user' | 'assistant',
      content: message.content,
    }));
  }
}
