import { getServerAuthSession } from "@/auth";
import { handleGridOperation } from "@/lib/controlPlane/grid/operations";

export const runtime = "nodejs";

export function POST(request: Request) {
  return handleGridOperation(request, process.env, getServerAuthSession);
}
