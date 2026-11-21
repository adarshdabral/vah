import { readdir, stat } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { isSupportedFile } from '../parsing/index.js';
import { documentIdForPath, sha256File } from './checksum.js';

export type DiscoveredFile = {
  id: string;
  relativePath: string;
  absolutePath: string;
  name: string;
  extension: string;
  size: number;
  checksum: string;
};

const MAX_FILE_BYTES = 25 * 1024 * 1024;

async function walk(directory: string, root: string, found: DiscoveredFile[]): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const absolutePath = join(directory, entry.name);

    if (entry.isDirectory()) {
      await walk(absolutePath, root, found);
      continue;
    }
    if (!entry.isFile() || !isSupportedFile(entry.name)) continue;

    const info = await stat(absolutePath);
    if (info.size === 0) throw new Error(`Empty document: ${entry.name}`);
    if (info.size > MAX_FILE_BYTES) throw new Error(`Document too large: ${entry.name}`);

    const relativePath = relative(root, absolutePath).split(sep).join('/');
    found.push({
      id: documentIdForPath(relativePath),
      relativePath,
      absolutePath,
      name: entry.name,
      extension: extname(entry.name).toLowerCase(),
      size: info.size,
      checksum: await sha256File(absolutePath)
    });
  }
}

export async function discoverDocuments(documentsDir: string): Promise<DiscoveredFile[]> {
  const found: DiscoveredFile[] = [];
  await walk(documentsDir, documentsDir, found);
  return found.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}
