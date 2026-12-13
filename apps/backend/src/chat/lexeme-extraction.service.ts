import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  LexemeCandidatesService,
  dialogueSentences,
  type LexemeCandidatesResult,
} from '../lexemes/lexeme-candidates.service';
import { buildDialogueText, type ExtractionMessage } from '../lexemes/extraction.prompt';
import { SessionEntity } from './entities/session.entity';
import { SessionMessageEntity } from './entities/session-message.entity';

/** Схлопнуть переносы и двойные пробелы (системные реплики отсекаем по пустоте). */
function flatten(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Лексика из занятия (`POST /api/sessions/:id/lexeme-candidates`).
 *
 * Здесь — только «что дали модели»: реплики занятия собираются в компактный
 * диалог (`buildDialogueText`, приоритет репликам ученика) и в список
 * предложений для поиска контекста. Промпт, вызов модели, пост-обработка и
 * отметки «уже есть» — в общем `LexemeCandidatesService`: сочинение
 * (`POST /api/essays/:id/lexeme-candidates`) ходит туда же с другим источником,
 * поэтому правила отбора и формат ответа у занятия и сочинения не расходятся.
 *
 * Ничего в словарь сервис не пишет: клиент сохраняет выбранное по одному
 * `POST /api/lexemes`.
 */
@Injectable()
export class ChatLexemeExtractionService {
  constructor(
    @InjectRepository(SessionEntity)
    private readonly sessions: Repository<SessionEntity>,
    @InjectRepository(SessionMessageEntity)
    private readonly messages: Repository<SessionMessageEntity>,
    private readonly candidates: LexemeCandidatesService,
  ) {}

  /** Кандидаты в словарь из занятия. */
  async extract(sessionId: number): Promise<LexemeCandidatesResult> {
    // `findOne` не видит мягко удалённые занятия — чужое и удалённое дают 404.
    const session = await this.sessions.findOne({ where: { id: sessionId } });
    if (!session) throw new NotFoundException(`Занятие ${sessionId} не найдено`);

    const messages = await this.messages.find({
      where: { sessionId: session.id },
      order: { id: 'ASC' },
    });

    // Системные реплики в диалог не идут: это не речь ученика и не ответ.
    const dialogue: ExtractionMessage[] = messages
      .filter((message) => message.role !== 'system' && flatten(message.content).length > 0)
      .map((message) => ({ role: message.role, content: message.content }));

    // Пустое занятие — не ошибка модели: диалог ещё не начался.
    if (dialogue.length === 0) {
      return { candidates: [], emptyReason: 'no_messages' };
    }

    return this.candidates.extract({
      source: 'session',
      text: buildDialogueText(dialogue),
      sentences: dialogueSentences(dialogue),
      label: `занятия #${session.id}`,
    });
  }
}
