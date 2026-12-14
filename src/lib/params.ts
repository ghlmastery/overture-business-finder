import type { SearchParams } from "./overture";

/** Parses search filters from a URL query string (shared by the preview and CSV export routes). */
export function parseSearchParams(q: URLSearchParams): SearchParams {
  const flag = (k: string) => q.get(k) === "1";
  const bbox = q.get("bbox")?.split(",").map(Number);
  return {
    areaId: q.get("area") || undefined,
    bbox: bbox?.length === 4 ? (bbox as [number, number, number, number]) : undefined,
    category: q.get("category") || undefined,
    name: q.get("name")?.trim() || undefined,
    hasWebsite: flag("web"),
    hasPhone: flag("phone"),
    hasEmail: flag("email"),
    minConfidence: Number(q.get("conf")) || 0,
    hideClosed: flag("open"),
  };
}
