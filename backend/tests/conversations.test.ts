import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeStore } from './helpers.js';

describe('backend conversation persistence', () => {
  function build() {
    const config = makeConfig();
    const store = makeStore();
    const app = createApp({ config, store, checkAiEngine: async () => true });
    return { app, store };
  }

  it('creates, lists, reads and deletes conversations', async () => {
    const { app, store } = build();

    const created = await request(app).post('/api/conversations').send({ conversationId: 'session-1' });
    expect(created.status).toBe(201);
    expect(created.body.data.conversation.id).toBe('session-1');

    store.appendMessage('session-1', 'user', 'Question');
    store.appendMessage('session-1', 'assistant', 'Answer', [{ documentName: 'policy.txt' }]);

    const list = await request(app).get('/api/conversations');
    expect(list.body.data.conversations.some((item: { id: string }) => item.id === 'session-1')).toBe(true);

    const messages = await request(app).get('/api/conversations/session-1/messages');
    expect(messages.body.data.messages).toHaveLength(2);
    expect(messages.body.data.messages[1].sources[0].documentName).toBe('policy.txt');

    const removed = await request(app).delete('/api/conversations/session-1');
    expect(removed.body.data.status).toBe('deleted');
    expect(store.listSessions()).toHaveLength(0);
    store.close();
  });

  it('returns 404 for messages of an unknown conversation', async () => {
    const { app, store } = build();
    const response = await request(app).get('/api/conversations/unknown/messages');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    store.close();
  });
});
