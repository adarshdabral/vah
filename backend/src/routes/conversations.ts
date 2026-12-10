import { Router, type Request, type Response } from 'express';
import { AppError } from '../errors.js';
import { success } from '../responses.js';
import type { ConversationStore } from '../storage/conversations.js';

export function createConversationsRouter(store: ConversationStore) {
  const router = Router();

  router.get('/', (_req: Request, res: Response) => {
    res.json(success(_req.requestId, { conversations: store.listSessions() }));
  });

  router.post('/', (req: Request, res: Response) => {
    const requestedId = typeof req.body?.conversationId === 'string' ? req.body.conversationId : undefined;
    const session = store.ensureSession(requestedId);
    res.status(201).json(success(req.requestId, { conversation: session }));
  });

  router.get('/:id/messages', (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!store.listSessions().some((session) => session.id === id)) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
    }
    res.json(success(req.requestId, { messages: store.getMessages(id) }));
  });

  router.patch('/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const title = typeof req.body?.title === 'string' ? req.body.title : '';
    if (!title.trim()) throw new AppError(400, 'VALIDATION_ERROR', 'Title is required');
    const session = store.renameSession(id, title);
    if (!session) throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
    res.json(success(req.requestId, { conversation: session }));
  });

  router.delete('/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    store.deleteSession(id);
    res.json(success(req.requestId, { conversationId: id, status: 'deleted' }));
  });

  return router;
}
