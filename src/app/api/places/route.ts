import { searchPlaces, UserError } from "@/lib/overture";
import { parseSearchParams } from "@/lib/params";

export const maxDuration = 300;

export async function GET(req: Request) {
  const params = parseSearchParams(new URL(req.url).searchParams);
  const started = Date.now();
  try {
    const { total, rows } = await searchPlaces(params, 1000);
    return Response.json({ total, rows, ms: Date.now() - started });
  } catch (err) {
    if (err instanceof UserError) return Response.json({ error: err.message }, { status: 400 });
    console.error(err);
    return Response.json({ error: "Search failed. Try a smaller area or add a category." }, { status: 500 });
  }
}
