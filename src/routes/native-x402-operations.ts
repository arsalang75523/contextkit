import { Hono, type Context } from "hono";
import { requireApiKey } from "@/middleware/auth";
import { operationHeaders, operationIdentity } from "@/middleware/native-x402-operation";
import { NativeOperationError, NativeX402OperationService, operationStatus } from "@/services/native-x402-operation";
import type { AppBindings } from "@/types/bindings";

export const nativeX402OperationRoutes = new Hono<AppBindings>();

nativeX402OperationRoutes.get("/x402/operations/:id", async c => {
  if (c.req.header("authorization")) return requireApiKey("context:write")(c, async () => { c.res = await getStatus(c); });
  return getStatus(c);
});

async function getStatus(c: Context<AppBindings>) {
  c.header("Cache-Control", "private, no-store");
  const token = c.req.header("X-ContextKit-Operation-Token");
  if (!token || token.length > 4096) return c.json({ error: { code: "operation_token_required", message: "The private operation token is required.", requestId: c.get("requestId") } }, 401);
  try {
    const service = new NativeX402OperationService(c.env);
    const operation = await service.status(c.req.param("id") ?? "", token, operationIdentity(c));
    const status = operationStatus(operation);
    operationHeaders(c, status);
    const pending = status.status === "pending" || status.status === "executing";
    if (pending) c.header("Retry-After", "30");
    return c.json({ ...status, resultAvailable: Boolean(await service.cachedResult(operation)),
      message: "Resume the original operation with its token and unchanged body. Do not send an additional payment." }, pending ? 202 : 200);
  } catch (error) {
    if (error instanceof NativeOperationError) return c.json({ error: { code: error.code, message: error.message, requestId: c.get("requestId") } }, error.status);
    throw error;
  }
}
