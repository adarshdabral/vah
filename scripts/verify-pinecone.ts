import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envPath = resolve(root, 'ai/.env');
for (const line of readFileSync(envPath,'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}

import { loadConfig } from '../ai/src/config.ts';
import { createPineconeStore } from '../ai/src/vector/pinecone-client.ts';

function vec(seed){
  const v = new Array(768).fill(0);
  for(let i=0;i<768;i++) v[i] = ((i*31+seed)%1000)/1000;
  let n=0; for(const x of v) n+=x*x; n=Math.sqrt(n)||1; return v.map(x=>x/n);
}

const config = loadConfig();
if(!config.PINECONE_API_KEY){ console.log(JSON.stringify({ok:false, reason:'not_configured'})); process.exit(0); }
const store = createPineconeStore(config);
await store.ensureReady();
const testA = `test_ds_A_${Date.now()}`;
const testB = `test_ds_B_${Date.now()}`;
const recs=[
  {id:`${testA}:1`, values:vec(1), metadata:{datasetId:testA, documentId:testA, documentName:'testA', fileType:'txt', chunkId:'c1', chunkIndex:0, pageNumber:1, checksum:'x', embeddingModel:'test', excerpt:'alpha revenue test'}},
  {id:`${testA}:2`, values:vec(2), metadata:{datasetId:testA, documentId:testA, documentName:'testA', fileType:'txt', chunkId:'c2', chunkIndex:1, pageNumber:1, checksum:'x', embeddingModel:'test', excerpt:'beta margin test'}},
  {id:`${testB}:1`, values:vec(3), metadata:{datasetId:testB, documentId:testB, documentName:'testB', fileType:'txt', chunkId:'c1', chunkIndex:0, pageNumber:1, checksum:'x', embeddingModel:'test', excerpt:'other dataset'}},
];
await store.upsert(recs);
await new Promise(r=>setTimeout(r, 8000));
const qA = await store.query(vec(1), 10);
const foundA = qA.filter(m=>m.metadata?.datasetId===testA).length;
const foundBOtherQuery = qA.filter(m=>m.metadata?.datasetId===testB).length;
await store.deleteByFilter({datasetId:{$eq:testA}});
await new Promise(r=>setTimeout(r, 8000));
const qAfter = await store.query(vec(1), 10);
const stillA = qAfter.filter(m=>m.metadata?.datasetId===testA).length;
const stillB = qAfter.filter(m=>m.metadata?.datasetId===testB).length;
await store.deleteByFilter({datasetId:{$eq:testB}});
console.log(JSON.stringify({ok:true, testA, testB, foundA, foundBOtherQuery, stillA, stillB}));
