# Business Finder

Search businesses from [Overture Maps](https://overturemaps.org) places data by city/region (exact boundary) or map view, filter by category, name, and contact info, see them on a map, and export to CSV.

No database to host: the server runs DuckDB and reads Overture's GeoParquet on S3 directly through `latest.ddb`, so it always uses the newest monthly release.

## Run locally

```bash
npm install
npm run dev          # http://localhost:3000
```

## Deploy to Vercel

1. Push this folder to a GitHub repo and import it in Vercel (or run `npx vercel` here).
2. In **Project → Settings → Environment Variables**, add `APP_PASSWORD` (any username works at the login prompt). Without it, the app is open to anyone with the URL.
3. Deploy. `vercel.json` pins functions to `pdx1` (Portland), next to Overture's S3 bucket in us-west-2, which keeps queries fast.

## Notes

- **Categories** come from `src/data/categories.json`. Refresh after Overture changes its taxonomy: `node scripts/build-categories.mjs` (about 2 minutes).
- **Speed:** a city + category search takes about 2–4 s once the server is warm. The first request after idle is slower because DuckDB downloads its extensions. Big areas with no category (e.g., a whole province) can take much longer.
- **Limits:** the table shows the top 1,000 results by confidence; CSV export streams up to 250,000 rows.
- **Licence:** Overture places data is CDLA-Permissive-2.0. Keep the attribution line in the app.
