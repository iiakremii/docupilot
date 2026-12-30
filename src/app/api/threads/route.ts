import { getDb } from "@/lib/db";
import { listThreads } from "@/lib/threads";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(listThreads(getDb()));
}
