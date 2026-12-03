import { Injectable } from '@nestjs/common';
import type { LlmMessage } from '../llm/llm.types';
import type { LearnerProfile } from '../profile/profile.service';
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
 * нужна экрану, а не модели), цели, частые ошибки с примерами, методика и
 * резюме занятия. Личных заметок владельца здесь нет и быть не может
 * (`docs/tutor/30-ai-and-agents.md`).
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
  ): LlmMessage[] {
    return [
      { role: 'system', content: this.systemPrompt(profile, session) },
      ...this.window(history),
    ];
  }

  /** Системная часть: роль, профиль ученика, правила занятия. */
  systemPrompt(profile: PromptProfile, session: PromptSession): string {
    const lines: string[] = [
      'Ты — терпеливый репетитор английского языка. Ученик — взрослый русскоязычный,',
      'занимается один на один, чтобы свободнее говорить и меньше ошибаться.',
      '',
      'Как вести занятие:',
      '- объяснения и разбор — по-русски, примеры и упражнения — по-английски;',
      '- отвечай коротко и по делу: 3–8 предложений, если не просят подробнее;',
      '- если в реплике ученика есть ошибка, покажи исправленный вариант и одной',
      '  строкой объясни правило; не переписывай весь ответ ученика;',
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

    if (profile.errors.length > 0) {
      const errors = profile.errors
        .map((error) => {
          const when = formatPromptDate(error.lastSeen);
          return `  • ${error.kind} — пример: «${error.example}»${when ? ` (замечено ${when})` : ''}`;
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

    if (session.summary) {
      lines.push('', `Резюме прошлых занятий: ${session.summary}`);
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
