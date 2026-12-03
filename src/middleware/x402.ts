import type { MiddlewareHandler } from "hono";
import { bankrHostedUrl, bankrPayload } from "@/lib/bankr-x402";
import type { AppBindings } from "@/types/bindings";
import type { BillableEndpoint } from "@/types/api";
import { directX402DisabledError } from "@/services/payment-service";

export function x402PaymentRequired(endpoint: BillableEndpoint): MiddlewareHandler<AppBindings> {
  return async (c) => {
    // This is migration guidance, not a payable x402 challenge. Never forward
    // existing signatures or redirect POST bodies/credentials to another origin.
    c.header("Cache-Control", "no-store");
    return c.json({
      error: {
        code: directX402DisabledError,
        message: "Direct x402 payments are disabled because settlement and replay protection are not guaranteed. " +
          "Start a new paid request at the Bankr hosted URL, or use an authenticated API request with sufficient account credits. " +
          "Do not resend an existing payment signature.",
        requestId: c.get("requestId")
      },
      accepts: [],
      hosted: {
        url: bankrHostedUrl(endpoint),
        method: "POST",
        payloadDefaults: bankrPayload(endpoint, {}),
        instructions: "Send your original JSON body with these routing defaults. Preserve an existing skill operation mode. " +
          "For core operations, set endpoint to the requested operation. Obtain payment requirements from Bankr, not this route."
      }
    }, 402);
  };
}
