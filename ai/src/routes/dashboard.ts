import { Router, type Request, type Response } from 'express';
import { buildDocumentFolders } from '../analytics/folders.js';
import { type BusinessProfileData, profileCompleteness } from '../business/profile.js';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';
import type { MemoryStatus } from '../storage/database.js';
import { STRATEGY_CATEGORIES } from '../strategy/generator.js';

function countBy<T extends string>(values: T[], keys: readonly T[]): Record<T, number> {
  const counts = Object.fromEntries(keys.map((key) => [key, 0])) as Record<T, number>;
  for (const value of values) {
    if (value in counts) counts[value] += 1;
  }
  return counts;
}

/**
 * Aggregates only real persisted state. Nothing is estimated or inferred; empty
 * arrays and zero counts mean the underlying record does not exist yet.
 */
export function createDashboardRouter(runtime: Runtime) {
  const router = Router();

  router.get('/', (req: Request, res: Response) => {
    const allFiles = runtime.store.listFileDocuments();
    // Soft-deleted rows are retained for audit but no longer represent an uploaded file.
    const files = allFiles.filter((document) => document.status !== 'deleted');
    const profileRecord = runtime.store.getBusinessProfile();
    const profileData = (profileRecord?.data ?? {}) as BusinessProfileData;
    const completeness = profileCompleteness(profileData);

    const memories = runtime.store.listMemories();
    const memoryStatuses: MemoryStatus[] = [
      'candidate', 'active', 'conflict', 'rejected', 'superseded', 'deleted'
    ];
    const memoryCategories = [...new Set(memories.map((memory) => memory.category))];

    const strategies = runtime.store.listStrategies({ limit: 500 });
    const strategyCategories = STRATEGY_CATEGORIES.map((category) => category.value);
    const latestByCategory = strategyCategories.map((category) => {
      const latest = strategies.find((strategy) => strategy.category === category);
      return latest
        ? {
            id: latest.id,
            category: latest.category,
            title: latest.title,
            evidenceStatus: latest.evidenceStatus,
            priority: latest.priority,
            createdAt: latest.createdAt
          }
        : null;
    });

    const profileDocument = runtime.store.getDocument('business-profile');
    const activeMemoryDocumentCount = memories.filter((memory) => memory.status === 'active').length;

    res.json(success(req.requestId, {
      profile: {
        configured: Boolean(profileRecord),
        completeness: completeness.percentage,
        completedSections: completeness.completedSections,
        totalSections: completeness.totalSections,
        missingSections: completeness.missingSections,
        version: profileRecord?.version ?? 0,
        updatedAt: profileRecord?.updatedAt ?? null,
        indexed: profileDocument?.status === 'indexed'
      },
      documents: {
        total: files.length,
        indexed: files.filter((document) => document.status === 'indexed').length,
        processing: files.filter((document) => document.status === 'processing').length,
        failed: files.filter((document) => document.status === 'failed').length,
        chunks: files.reduce((total, document) => total + document.chunkCount, 0)
      },
      folders: buildDocumentFolders(allFiles),
      memories: {
        total: memories.length,
        needsReview: memories.filter((memory) => memory.status === 'candidate' || memory.status === 'conflict').length,
        active: memories.filter((memory) => memory.status === 'active').length,
        byStatus: countBy(memories.map((memory) => memory.status), memoryStatuses),
        byCategory: Object.fromEntries(memoryCategories.map((category) => [
          category,
          memories.filter((memory) => memory.category === category).length
        ])),
        indexed: activeMemoryDocumentCount
      },
      strategies: {
        total: strategies.length,
        sufficient: strategies.filter((strategy) => strategy.evidenceStatus === 'sufficient').length,
        insufficient: strategies.filter((strategy) => strategy.evidenceStatus === 'insufficient').length,
        byCategory: Object.fromEntries(strategyCategories.map((category) => [
          category,
          strategies.filter((strategy) => strategy.category === category).length
        ])),
        latestByCategory
      }
    }));
  });

  return router;
}
