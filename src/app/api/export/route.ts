import { placesCsvStream } from "@/lib/overture";
import { parseSearchParams } from "@/lib/params";

export const maxDuration = 300;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const params = parseSearchParams(q);
  const file = (q.get("filename") || "overture-places").replace(/[^\w.-]+/g, "_").slice(0, 80);
  // Streamed, so large exports aren't limited by the serverless response-size cap.
  return new Response(placesCsvStream(params), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
