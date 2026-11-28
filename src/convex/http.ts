import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { auth } from "./auth";
import { platformWebhook, schoolWebhook } from "./paymentWebhooks";

const http = httpRouter();

auth.addHttpRoutes(http);

/* -------------------------------------------------------------------------- */
/* Phase 16 — payment provider webhooks                                        */
/* -------------------------------------------------------------------------- */

http.route({
  path: "/payments/webhook/platform",
  method: "POST",
  handler: platformWebhook,
});

http.route({
  pathPrefix: "/payments/webhook/school/",
  method: "POST",
  handler: schoolWebhook,
});

/* -------------------------------------------------------------------------- */
/* Phase 16 — public school branding asset                                     */
/*                                                                            */
/* Logos must load for signed-out users on a branded login screen, so this is  */
/* the only public file route. It serves exactly one image for one school and  */
/* never exposes storage ids, private documents or other tenants' files.       */
/* -------------------------------------------------------------------------- */

const brandingAsset = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const prefix = "/branding/logo/";
  const rest = url.pathname.startsWith(prefix)
    ? url.pathname.slice(prefix.length)
    : "";
  const [rawSchoolId, maybeKind] = rest.split("/");
  if (!rawSchoolId) {
    return new Response("Not found", { status: 404 });
  }
  const kind = maybeKind === "favicon" ? "favicon" : "logo";
  try {
    const asset = await ctx.runQuery(internal.branding.brandingAsset, {
      // The query validates the id against the schools table.
      schoolId: rawSchoolId as never,
      kind,
    });
    if (!asset) {
      return new Response("Not found", { status: 404 });
    }
    const blob = await ctx.storage.get(asset.storageId);
    if (!blob) {
      return new Response("Not found", { status: 404 });
    }
    return new Response(blob, {
      status: 200,
      headers: {
        "Content-Type": asset.contentType,
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
});

http.route({
  pathPrefix: "/branding/logo/",
  method: "GET",
  handler: brandingAsset,
});

export default http;
