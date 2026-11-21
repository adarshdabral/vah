import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { makeConfig, makeRuntime } from './helpers.js';

function appWithToken(token: string) {
  const config = makeConfig({ AI_ENGINE_TOKEN: token });
  return createApp({ config, runtime: makeRuntime(config), checkOllama: async () => true });
}

describe('AI Engine internal authentication', () => {
  const body = { message: 'hello', history: [], requestId: 'req-1' };

  it('rejects requests without a token', async () => {
    const response = await request(appWithToken('secret')).post('/ai/chat').send(body);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects requests with an invalid token', async () => {
    const response = await request(appWithToken('secret'))
      .post('/ai/chat')
      .set('Authorization', 'Bearer wrong')
      .send(body);
    expect(response.status).toBe(401);
  });

  it('accepts requests with the shared token', async () => {
    const response = await request(appWithToken('secret'))
      .post('/ai/chat')
      .set('Authorization', 'Bearer secret')
      .send(body);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/x-ndjson/);
  });

  it('leaves the public health endpoint unauthenticated', async () => {
    const response = await request(appWithToken('secret')).get('/health');
    expect(response.status).toBe(200);
  });
});
