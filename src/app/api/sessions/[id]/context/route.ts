import { contextBreakdown } from "@/lib/contextUsage";
import { getProvider } from "@/lib/providers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// What fills this session's context window, by category.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await (await getProvider()).getSession(id);
  if (!session) return Response.json({ error: "session not found" }, { status: 404 });
  const b = await contextBreakdown({ id, cwd: session.cwd, context: session.context });
  return b ? Response.json(b) : Response.json({ error: "Claude didn't report its context." }, { status: 502 });
}

// { action: "compact" } runs /compact; { action: "handoff" } returns a note to start a fresh session from.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { action } = (await req.json()) as { action?: string };
  try {
    if (action === "compact") {
      await (await getProvider()).compact(id);
      return Response.json({ ok: true });
    }
    if (action === "handoff") return Response.json(await (await getProvider()).handoffNote(id));
    return Response.json({ error: "bad action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 409 });
  }
}
