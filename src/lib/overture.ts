import "server-only";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COLUMNS, type Location, type Place } from "./types";

/**
 * One DuckDB instance per server process, attached to Overture's `latest.ddb`
 * (a view per feature type over the newest release's GeoParquet on S3).
 * Each request gets its own connection so session variables don't collide.
 */
let instancePromise: Promise<DuckDBInstance> | null = null;

function getInstance(): Promise<DuckDBInstance> {
  instancePromise ??= (async () => {
    const onVercel = !!process.env.VERCEL;
    const db = await DuckDBInstance.create(":memory:", {
      // Vercel's filesystem is read-only except /tmp, where extensions get cached.
      ...(onVercel ? { home_directory: "/tmp", extension_directory: "/tmp/duckdb_ext", memory_limit: "1GB" } : {}),
    });
    const c = await db.connect();
    await c.run(`INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs;
      SET s3_region = 'us-west-2';
      ATTACH 'https://stac.overturemaps.org/latest.ddb' AS overture (READ_ONLY);`);
    c.closeSync();
    return db;
  })().catch((err) => {
    instancePromise = null; // retry on the next request instead of caching the failure
    throw err;
  });
  return instancePromise;
}

export class UserError extends Error {}

const TOO_BIG =
  "This search is too big to finish in time. Pick a smaller area (a city instead of a country or province) or add a category.";

/**
 * Runs `fn` on a fresh connection. If it takes longer than `timeoutMs`, the query is cancelled
 * and a UserError is thrown, so huge searches fail cleanly before the serverless time limit.
 */
async function withConnection<T>(fn: (c: DuckDBConnection) => Promise<T>, timeoutMs = 60_000): Promise<T> {
  const db = await getInstance();
  const c = await db.connect();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    c.interrupt();
  }, timeoutMs);
  try {
    await c.run("LOAD spatial; LOAD httpfs;");
    return await fn(c);
  } catch (err) {
    if (timedOut) throw new UserError(TOO_BIG);
    throw err;
  } finally {
    clearTimeout(timer);
    c.closeSync();
  }
}

// ---------- Locations (division areas: countries, regions, counties, cities, neighbourhoods) ----------

const SUBTYPE_RANK = `CASE subtype
  WHEN 'country' THEN 0 WHEN 'region' THEN 1 WHEN 'county' THEN 2 WHEN 'locality' THEN 3
  WHEN 'localadmin' THEN 4 WHEN 'borough' THEN 5 WHEN 'macrohood' THEN 6 WHEN 'neighborhood' THEN 7 ELSE 8 END`;

export async function searchLocations(q: string): Promise<Location[]> {
  return withConnection(async (c) => {
    const rows = (
      await c.runAndReadAll(
        `SELECT id, names.primary AS name, subtype, country, region,
                bbox.xmin AS w, bbox.ymin AS s, bbox.xmax AS e, bbox.ymax AS n
         FROM overture.division_area
         WHERE class = 'land' AND names.primary ILIKE $prefix
         ORDER BY (lower(names.primary) = lower($exact)) DESC, ${SUBTYPE_RANK}, (bbox.xmax - bbox.xmin) * (bbox.ymax - bbox.ymin) DESC
         LIMIT 20`,
        { prefix: `${q.replace(/[%_\\]/g, "\\$&")}%`, exact: q },
      )
    ).getRowObjectsJson();
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      subtype: String(r.subtype),
      country: (r.country as string) ?? null,
      region: (r.region as string) ?? null,
      bbox: [Number(r.w), Number(r.s), Number(r.e), Number(r.n)],
    }));
  });
}

// ---------- Places ----------

export type SearchParams = {
  /** A division_area id (exact boundary), or a bbox [w,s,e,n] (map view). One is required. */
  areaId?: string;
  bbox?: [number, number, number, number];
  /** A taxonomy id; matches it and every sub-category beneath it. */
  category?: string;
  /** Substring match on the business name. */
  name?: string;
  hasWebsite?: boolean;
  hasPhone?: boolean;
  hasEmail?: boolean;
  minConfidence?: number;
  hideClosed?: boolean;
};

const SELECT_COLUMNS = `
  names.primary AS name,
  taxonomy.primary AS category,
  array_to_string(taxonomy.hierarchy, ' > ') AS category_path,
  array_to_string(websites, ' ; ') AS website,
  array_to_string(phones, ' ; ') AS phone,
  array_to_string(emails, ' ; ') AS email,
  array_to_string(socials, ' ; ') AS socials,
  addresses[1].freeform AS address,
  addresses[1].locality AS city,
  addresses[1].region AS region,
  addresses[1].postcode AS postcode,
  addresses[1].country AS country,
  brand.names.primary AS brand,
  operating_status AS status,
  round(confidence, 3) AS confidence,
  round(ST_X(geometry), 6) AS lon,
  round(ST_Y(geometry), 6) AS lat,
  array_to_string(list_distinct([s.dataset FOR s IN sources]), ', ') AS sources,
  id AS overture_id`;

const finite = (n: unknown) => typeof n === "number" && Number.isFinite(n);

/**
 * Resolves the search area to numeric bbox bounds (inlined as literals so DuckDB can skip
 * Parquet row groups by their stats) and, for a named area, stores its exact boundary in a
 * session variable for ST_Intersects. Returns the WHERE clause and its bound parameters.
 */
async function buildFilter(c: DuckDBConnection, p: SearchParams) {
  type Box = [number, number, number, number];
  let boxes: Box[] = p.bbox ? [p.bbox] : [];
  const where: string[] = [];
  const values: Record<string, string | number> = {};

  if (p.areaId) {
    // If the client sent the area's bbox, use it to let DuckDB skip most division_area row groups.
    const hint = p.bbox?.every(finite)
      ? ` AND bbox.xmin BETWEEN ${p.bbox[0] - 0.01} AND ${p.bbox[0] + 0.01} AND bbox.ymin BETWEEN ${p.bbox[1] - 0.01} AND ${p.bbox[1] + 0.01}`
      : "";
    await c.run(
      `CREATE OR REPLACE TEMP TABLE area AS
         SELECT subtype, country, geometry FROM overture.division_area WHERE id = $id${hint} LIMIT 1`,
      { id: p.areaId },
    );
    const area = (await c.runAndReadAll(`SELECT subtype, country FROM area`)).getRowObjectsJson()[0];
    if (!area) throw new UserError("That location no longer exists in the latest release. Search for it again.");
    await c.run(`SET VARIABLE boundary = (SELECT geometry FROM area)`);

    // Bounding boxes of the boundary's pieces, grouped by hemisphere. Areas that cross the
    // 180° line (Alaska's Aleutians, Russia, Fiji, NZ's Chatham Islands) would otherwise get a
    // box spanning the whole planet and scan every place on Earth.
    const parts = (
      await c.runAndReadAll(
        `SELECT min(ST_XMin(g)) AS w, min(ST_YMin(g)) AS s, max(ST_XMax(g)) AS e, max(ST_YMax(g)) AS n
         FROM (SELECT unnest(ST_Dump(geometry)).geom AS g FROM area)
         GROUP BY ST_XMin(g) >= 0`,
      )
    ).getRowObjectsJson().map((r) => [Number(r.w), Number(r.s), Number(r.e), Number(r.n)] as Box);
    const whole: Box = [
      Math.min(...parts.map((b) => b[0])), Math.min(...parts.map((b) => b[1])),
      Math.max(...parts.map((b) => b[2])), Math.max(...parts.map((b) => b[3])),
    ];
    boxes = whole[2] - whole[0] > 180 ? parts : [whole];

    if (area.subtype === "country" && area.country) {
      // Testing millions of points against a detailed national border is slow; the address's
      // country code gives the same answer (every place sampled had one). Don't add an
      // ST_Intersects fallback inside an OR: DuckDB evaluates both sides for every row.
      where.push(`addresses[1].country = $cc`);
      values.cc = String(area.country);
    } else {
      where.push(`ST_Intersects(getvariable('boundary'), geometry)`);
    }
  }
  if (!boxes.length || !boxes.every((b) => b.every(finite))) {
    throw new UserError("Pick a location or use the current map view.");
  }
  // Numeric literals (not parameters) so DuckDB can skip Parquet row groups using their bbox stats.
  where.unshift(
    "(" + boxes.map(([w, s, e, n]) => `(bbox.xmin BETWEEN ${w} AND ${e} AND bbox.ymin BETWEEN ${s} AND ${n})`).join(" OR ") + ")",
  );
  if (p.category) {
    where.push(`list_contains(taxonomy.hierarchy, $category)`);
    values.category = p.category;
  }
  if (p.name) {
    where.push(`names.primary ILIKE $name`);
    values.name = `%${p.name.replace(/[%_\\]/g, "\\$&")}%`;
  }
  if (p.hasWebsite) where.push(`len(websites) > 0`);
  if (p.hasPhone) where.push(`len(phones) > 0`);
  if (p.hasEmail) where.push(`len(emails) > 0`);
  if (p.minConfidence && p.minConfidence > 0) where.push(`confidence >= ${Number(p.minConfidence)}`);
  if (p.hideClosed) where.push(`coalesce(operating_status, '') <> 'permanently_closed'`);
  return { where: where.join("\n  AND "), values };
}

export const MAX_ROWS = 250_000;

// ---------- Result cache ----------
// A search saves its full result set to /tmp so a following CSV export can stream it instead of
// re-running the query. On Vercel the export may land on a different instance; then the file
// isn't there and the export just runs the query again.

const CACHE_DIR = join(tmpdir(), "overture-results");
const CACHE_TTL_MS = 60 * 60 * 1000;

function cachePath(p: SearchParams) {
  const key = createHash("sha1").update(JSON.stringify(p)).digest("hex");
  return join(CACHE_DIR, `${key}.parquet`);
}

function freshCacheFile(p: SearchParams): string | null {
  const file = cachePath(p);
  try {
    return Date.now() - statSync(file).mtimeMs < CACHE_TTL_MS ? file : null;
  } catch {
    return null;
  }
}

function pruneCache() {
  try {
    for (const f of readdirSync(CACHE_DIR)) {
      const path = join(CACHE_DIR, f);
      if (Date.now() - statSync(path).mtimeMs > CACHE_TTL_MS) unlinkSync(path);
    }
  } catch {
    /* best effort */
  }
}

/** Preview: up to `limit` rows plus the total match count (capped at MAX_ROWS). */
export async function searchPlaces(p: SearchParams, limit = 1000) {
  return withConnection(async (c) => {
    const { where, values } = await buildFilter(c, p);
    await c.run(
      `CREATE TEMP TABLE hits AS SELECT ${SELECT_COLUMNS} FROM overture.place WHERE ${where}
       ORDER BY confidence DESC NULLS LAST LIMIT ${MAX_ROWS}`,
      values,
    );
    const total = Number((await c.runAndReadAll(`SELECT count(*) AS n FROM hits`)).getRowObjectsJson()[0].n);
    const rows = (
      await c.runAndReadAll(`SELECT * FROM hits ORDER BY confidence DESC NULLS LAST LIMIT ${Math.floor(limit)}`)
    ).getRowObjectsJson() as Place[];
    if (total > rows.length) {
      // Only worth caching when the browser didn't get everything (it exports small results itself).
      try {
        mkdirSync(CACHE_DIR, { recursive: true });
        pruneCache();
        await c.run(`COPY (SELECT * FROM hits ORDER BY confidence DESC NULLS LAST) TO '${cachePath(p)}' (FORMAT parquet)`);
      } catch (err) {
        console.error("result cache write failed", err);
      }
    }
    return { total, rows };
  }, 240_000); // under Vercel's 300 s function limit, with room for a cold start
}

/** Streams every matching row as CSV (header first). Caps at `maxRows`. */
export function placesCsvStream(p: SearchParams, maxRows = MAX_ROWS): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return new ReadableStream({
    async start(controller) {
      try {
        await withConnection(async (c) => {
          const cached = freshCacheFile(p);
          let result;
          if (cached) {
            result = await c.stream(`SELECT ${COLUMNS.join(", ")} FROM read_parquet('${cached}') LIMIT ${Math.floor(maxRows)}`);
          } else {
            const { where, values } = await buildFilter(c, p);
            result = await c.stream(
              `SELECT ${SELECT_COLUMNS} FROM overture.place WHERE ${where} LIMIT ${Math.floor(maxRows)}`,
              values,
            );
          }
          controller.enqueue(enc.encode("\uFEFF" + COLUMNS.join(",") + "\r\n")); // BOM so Excel reads UTF-8
          for (let chunk = await result.fetchChunk(); chunk && chunk.rowCount > 0; chunk = await result.fetchChunk()) {
            const lines = chunk.getRows().map((r) => r.map(cell).join(",")).join("\r\n");
            controller.enqueue(enc.encode(lines + "\r\n"));
          }
        }, 270_000); // just under Vercel's 300 s function limit
      } catch (err) {
        // Headers are already sent, so report the failure inside the file rather than as a broken download.
        console.error(err);
        const msg = err instanceof UserError ? err.message : "Export failed partway through. Try a smaller area.";
        controller.enqueue(enc.encode(`\r\n"EXPORT INCOMPLETE: ${msg}"\r\n`));
      }
      controller.close();
    },
  });
}
