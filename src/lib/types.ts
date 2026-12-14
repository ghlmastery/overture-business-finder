// Types shared by the server (DuckDB queries) and the browser UI.

export type Location = {
  id: string;
  name: string;
  subtype: string;
  country: string | null;
  region: string | null;
  bbox: [number, number, number, number];
};

/** Flat output columns, in CSV order. */
export const COLUMNS = [
  "name", "category", "category_path", "website", "phone", "email", "socials",
  "address", "city", "region", "postcode", "country", "brand", "status",
  "confidence", "lon", "lat", "sources", "overture_id",
] as const;

export type Place = Record<(typeof COLUMNS)[number], string | number | null>;
