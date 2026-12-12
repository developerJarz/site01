import { requireAdmin } from "@/lib/admin-auth";
import { streamDocumentForStaff } from "@/lib/identity/service";
import { handle, objectId } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Streams one identity document image to staff with document access. The browser only ever sees
 * this authenticated, non-cacheable URL; the storage link is signed per request and expires in 60s.
 */
export const GET = handle(async (req: Request, ctx: { params: Promise<{ docId: string }> }) => {
  const gate = await requireAdmin("kyc.documents");
  if (!gate.ok) return gate.response;
  const docId = objectId((await ctx.params).docId, "document");
  const id = (gate.session.user as { id?: string }).id || "";
  return streamDocumentForStaff(docId, { id, role: gate.role, canViewDocuments: true }, req);
});
