import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { profileCompleteness, profileToPages } from '../src/business/profile.js';
import { makeConfig, makeRuntime } from './helpers.js';

function buildApp() {
  const config = makeConfig();
  const runtime = makeRuntime(config);
  const app = createApp({ config, runtime, checkOllama: async () => true });
  return { app, config, runtime };
}

function auth(config: { AI_ENGINE_TOKEN: string }) {
  return `Bearer ${config.AI_ENGINE_TOKEN}`;
}

describe('business profile', () => {
  it('computes completeness and labelled section pages', () => {
    const completeness = profileCompleteness({ businessName: 'Acme', overview: 'Outdoor gear' });
    expect(completeness.percentage).toBe(20);
    expect(completeness.completedSections).toBe(2);
    expect(completeness.missingSections.map((item) => item.field)).toContain('targetAudience');

    const pages = profileToPages({ businessName: 'Acme', category: 'Retail' });
    expect(pages).toHaveLength(2);
    expect(pages[0].text).toContain('Business name: Acme');
    expect(pages[1].text).toContain('Business category: Retail');
  });

  it('persists partial updates without losing earlier sections and indexes a virtual document', async () => {
    const { app, config, runtime } = buildApp();

    const created = await request(app)
      .put('/ai/business/profile')
      .set('Authorization', auth(config))
      .send({ businessName: 'Acme Outdoors', overview: 'Premium hiking equipment retailer.' });
    expect(created.status).toBe(200);
    expect(created.body.data.profile.data.businessName).toBe('Acme Outdoors');
    expect(created.body.data.completeness.percentage).toBe(20);
    expect(created.body.data.indexing.indexed).toBe(true);

    const updated = await request(app)
      .put('/ai/business/profile')
      .set('Authorization', auth(config))
      .send({ targetAudience: 'Independent outdoor stores', challenges: 'Seasonal demand' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.profile.data.businessName).toBe('Acme Outdoors');
    expect(updated.body.data.profile.data.overview).toBe('Premium hiking equipment retailer.');
    expect(updated.body.data.profile.data.targetAudience).toBe('Independent outdoor stores');
    expect(updated.body.data.profile.version).toBe(2);

    const document = runtime.store.getDocument('business-profile');
    expect(document?.sourceType).toBe('business_profile');
    expect(document?.status).toBe('indexed');
    expect(runtime.store.getChunks('business-profile').length).toBeGreaterThan(0);
    expect(document?.name).toBe('Business profile');

    // Virtual profile records are never exposed as uploaded files.
    const listed = await request(app).get('/ai/documents').set('Authorization', auth(config));
    expect(listed.body.data.documents).toEqual([]);

    const fetched = await request(app).get('/ai/business/profile').set('Authorization', auth(config));
    expect(fetched.body.data.profile.data.businessName).toBe('Acme Outdoors');
    expect(fetched.body.data.completeness.completedSections).toBe(4);
  });

  it('allows clearing a section and deleting the profile', async () => {
    const { app, config, runtime } = buildApp();
    await request(app)
      .put('/ai/business/profile')
      .set('Authorization', auth(config))
      .send({ businessName: 'Acme', overview: 'Gear' });

    const cleared = await request(app)
      .put('/ai/business/profile')
      .set('Authorization', auth(config))
      .send({ businessName: '' });
    expect(cleared.body.data.profile.data.businessName).toBe('');
    expect(cleared.body.data.profile.data.overview).toBe('Gear');

    const removed = await request(app)
      .delete('/ai/business/profile')
      .set('Authorization', auth(config));
    expect(removed.status).toBe(200);
    expect(removed.body.data.profile.data).toEqual({});
    expect(runtime.store.getDocument('business-profile')?.status).toBe('deleted');
  });
});
