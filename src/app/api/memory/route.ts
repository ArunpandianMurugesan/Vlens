import { getMemoryStatus, updateMemoryConfig } from "@/lib/topicMemory";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await getMemoryStatus());
}

export async function PATCH(req: Request) {
  try {
    return Response.json(await updateMemoryConfig(await req.json()));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
