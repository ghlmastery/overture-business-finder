// Builds src/data/categories.json from the latest Overture release.
// Run: node scripts/build-categories.mjs   (scans the global places taxonomy column; takes a few minutes)
import { DuckDBInstance } from '@duckdb/node-api';
import { writeFileSync } from 'node:fs';

const db = await DuckDBInstance.create(':memory:');
const c = await db.connect();
await c.run(`INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';
  ATTACH 'https://stac.overturemaps.org/latest.ddb' AS overture (READ_ONLY)`);
const rows = (await c.runAndReadAll(`
  SELECT taxonomy.hierarchy AS h, count(*)::BIGINT AS n
  FROM overture.place WHERE taxonomy.hierarchy IS NOT NULL GROUP BY 1`)).getRowObjectsJson();

// Roll counts up to every ancestor so parent categories show their full size.
const nodes = new Map();
for (const { h, n } of rows) {
  for (let i = 0; i < h.length; i++) {
    const id = h[i];
    const node = nodes.get(id) ?? { id, path: h.slice(0, i + 1), count: 0 };
    node.count += Number(n);
    nodes.set(id, node);
  }
}
const out = [...nodes.values()]
  .map(({ id, path, count }) => ({ id, path, count }))
  .sort((a, b) => b.count - a.count);
const release = (await c.runAndReadAll(`SELECT latest FROM 'https://stac.overturemaps.org/catalog.json'`)).getRowObjectsJson()[0].latest;
writeFileSync(new URL('../src/data/categories.json', import.meta.url), JSON.stringify({ release, categories: out }));
console.log(`wrote ${out.length} categories from release ${release}`);
