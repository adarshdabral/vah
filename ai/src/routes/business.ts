import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  type BusinessProfileData,
  indexBusinessProfile,
  mergeProfileData,
  normalizeProfileData,
  PROFILE_DOCUMENT_ID,
  profileCompleteness
} from '../business/profile.js';
import { AppError } from '../errors.js';
import { deleteDocument } from '../ingestion/pipeline.js';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';

const longText = z.string().max(50000);

const profilePatchSchema = z.object({
  businessName: longText.optional(),
  overview: longText.optional(),
  category: longText.optional(),
  productsServices: longText.optional(),
  targetAudience: longText.optional(),
  objectives: longText.optional(),
  challenges: longText.optional(),
  competitors: longText.optional(),
  pricingPositioning: longText.optional(),
  additionalInformation: longText.optional()
}).strict();

function profileResponse(runtime: Runtime) {
  const stored = runtime.store.getBusinessProfile();
  const data = (stored?.data ?? {}) as BusinessProfileData;
  return {
    profile: {
      data,
      version: stored?.version ?? 0,
      updatedAt: stored?.updatedAt ?? null
    },
    completeness: profileCompleteness(data)
  };
}

export function createBusinessRouter(runtime: Runtime) {
  const router = Router();

  router.get('/profile', (req: Request, res: Response) => {
    res.json(success(req.requestId, profileResponse(runtime)));
  });

  router.put('/profile', async (req: Request, res: Response) => {
    const parsed = profilePatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid business profile', parsed.error.issues);
    }

    const current = runtime.store.getBusinessProfile();
    const currentData = (current?.data ?? {}) as BusinessProfileData;
    const patch = normalizeProfileData(parsed.data as Record<string, unknown>);
    const merged = mergeProfileData(currentData, patch);
    const saved = runtime.store.saveBusinessProfile(merged);
    const indexing = await indexBusinessProfile(
      saved,
      runtime.config,
      runtime.store,
      runtime.embedder,
      runtime.vectorStore
    );

    res.json(success(req.requestId, {
      ...profileResponse(runtime),
      indexing
    }));
  });

  router.delete('/profile', async (req: Request, res: Response) => {
    runtime.store.clearBusinessProfile();
    await deleteDocument(PROFILE_DOCUMENT_ID, runtime.store, runtime.vectorStore);
    res.json(success(req.requestId, {
      profile: { data: {}, version: 0, updatedAt: null },
      completeness: profileCompleteness({})
    }));
  });

  return router;
}
