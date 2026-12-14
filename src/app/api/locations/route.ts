import { searchLocations } from "@/lib/overture";

export const maxDuration = 60;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return Response.json({ locations: [] });
  try {
    return Response.json({ locations: await searchLocations(q) });
  } catch (err) {
    console.error(err);
    return Response.json({ error: "Location search failed." }, { status: 500 });
  }
}
