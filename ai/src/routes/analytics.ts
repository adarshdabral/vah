import { Router, type Request, type Response } from 'express';
import { profileCompleteness, type BusinessProfileData } from '../business/profile.js';
import type { Runtime } from '../runtime.js';
import { success } from '../responses.js';
import { STRATEGY_CATEGORIES } from '../strategy/generator.js';
import { MEMORY_CATEGORIES, MEMORY_CATEGORY_LABELS } from '../memory/extractor.js';

/**
 * Categorised analytics derived from real indexed knowledge and Pinecone index stats.
 * No values are estimated; counts come from SQLite records and Pinecone describeIndexStats().
 */
export function createAnalyticsRouter(runtime: Runtime) {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const [pinecone, documents, profileRecord, memories, strategies] = await Promise.all([
      runtime.vectorStore.stats(),
      Promise.resolve(runtime.store.listDocuments()),
      Promise.resolve(runtime.store.getBusinessProfile()),
      Promise.resolve(runtime.store.listMemories()),
      Promise.resolve(runtime.store.listStrategies({ limit: 500 }))
    ]);

    const files = documents.filter((d) => d.sourceType === 'file');
    const indexedFiles = files.filter((d) => d.status === 'indexed');
    const profileDoc = documents.find((d) => d.id === 'business-profile') ?? null;
    const memoryDocs = documents.filter((d) => d.sourceType === 'business_memory');

    const fileTypes = ['pdf', 'docx', 'txt', 'xlsx', 'csv'];
    const byFileType = fileTypes.map((fileType) => {
      const items = files.filter((d) => d.fileType === fileType);
      return {
        category: fileType.toUpperCase(),
        key: fileType,
        documents: items.length,
        indexed: items.filter((d) => d.status === 'indexed').length,
        chunks: items.reduce((sum, d) => sum + d.chunkCount, 0)
      };
    });

    const statusOrder = ['indexed', 'processing', 'failed', 'deleted'];
    const byStatus = statusOrder.map((status) => ({
      category: status,
      count: files.filter((d) => d.status === status).length
    }));

    const bySourceType = [
      {
        category: 'Uploaded files',
        key: 'file',
        documents: files.length,
        indexed: indexedFiles.length,
        chunks: indexedFiles.reduce((sum, d) => sum + d.chunkCount, 0)
      },
      {
        category: 'Business profile',
        key: 'business_profile',
        documents: profileDoc ? 1 : 0,
        indexed: profileDoc?.status === 'indexed' ? 1 : 0,
        chunks: profileDoc?.status === 'indexed' ? profileDoc.chunkCount : 0
      },
      {
        category: 'Business memories',
        key: 'business_memory',
        documents: memoryDocs.length,
        indexed: memoryDocs.filter((d) => d.status === 'indexed').length,
        chunks: memoryDocs.filter((d) => d.status === 'indexed').reduce((sum, d) => sum + d.chunkCount, 0)
      }
    ];

    const memoryByCategory = MEMORY_CATEGORIES.map((category) => ({
      category,
      label: MEMORY_CATEGORY_LABELS[category],
      total: memories.filter((m) => m.category === category).length,
      active: memories.filter((m) => m.category === category && m.status === 'active').length,
      pending: memories.filter((m) => m.category === category && (m.status === 'candidate' || m.status === 'conflict')).length
    }));

    const memoryByStatus = ['active', 'candidate', 'conflict', 'rejected', 'superseded', 'deleted'].map((status) => ({
      category: status,
      count: memories.filter((m) => m.status === status).length
    }));

    const strategyByCategory = STRATEGY_CATEGORIES.map((category) => {
      const items = strategies.filter((s) => s.category === category.value);
      return {
        category: category.value,
        label: category.label,
        total: items.length,
        sufficient: items.filter((s) => s.evidenceStatus === 'sufficient').length,
        insufficient: items.filter((s) => s.evidenceStatus === 'insufficient').length,
        latestAt: items[0]?.createdAt ?? null
      };
    });

    const completeness = profileCompleteness((profileRecord?.data ?? {}) as BusinessProfileData);
    const pineconeNamespaces = Object.entries(pinecone.namespaces ?? {}).map(([name, value]) => ({
      name,
      recordCount: (value as { recordCount: number }).recordCount ?? 0
    }));

    const indexedKnowledgeChunks = bySourceType.reduce((sum, item) => sum + item.chunks, 0);

    res.json(success(req.requestId, {
      generatedAt: new Date().toISOString(),
      pinecone: {
        indexName: runtime.config.PINECONE_INDEX_NAME,
        totalRecordCount: pinecone.totalRecordCount,
        dimension: pinecone.dimension,
        namespaces: pineconeNamespaces
      },
      totals: {
        indexedKnowledgeRecords: pinecone.totalRecordCount,
        indexedKnowledgeChunks,
        uploadedFiles: files.length,
        indexedFiles: indexedFiles.length,
        profileConfigured: Boolean(profileRecord),
        profileCompleteness: completeness.percentage,
        memories: memories.length,
        activeMemories: memories.filter((m) => m.status === 'active').length,
        strategies: strategies.length
      },
      categories: {
        sourceType: bySourceType,
        fileType: byFileType,
        documentStatus: byStatus,
        memoryCategory: memoryByCategory,
        memoryStatus: memoryByStatus,
        strategyCategory: strategyByCategory
      },
      topDocuments: indexedFiles
        .slice()
        .sort((a, b) => b.chunkCount - a.chunkCount || a.name.localeCompare(b.name))
        .slice(0, 8)
        .map((d) => ({
          id: d.id,
          name: d.name,
          fileType: d.fileType,
          chunkCount: d.chunkCount,
          status: d.status,
          updatedAt: d.updatedAt
        }))
    }));
  });

  return router;
}
