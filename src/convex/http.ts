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

/* -------------------------------------------------------------------------- */
/* Phase 17 — eSSL biometric bus punches                                       */
/*                                                                            */
/* This route only checks the bearer token, the JSON shape and the serial.     */
/* Per-punch meaning (person, timestamp, direction, duplicates) is decided in  */
/* one place: the `ingestPush` mutation in `essl.ts`.                         */
/* -------------------------------------------------------------------------- */

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

const esslPunch = httpAction(async (ctx, request) => {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : "";
  if (!token) {
    return json({ error: "missing_token" }, 401);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const body = asRecord(payload);
  const serial =
    body && typeof body.serial === "string" ? body.serial.trim() : "";
  const rawPunches = body && Array.isArray(body.punches) ? body.punches : [];
  if (!serial) {
    return json({ error: "missing_serial" }, 400);
  }
  if (rawPunches.length === 0) {
    return json({ error: "no_punches" }, 400);
  }

  const result = await ctx.runMutation(internal.essl.ingestPush, {
    serial,
    token,
    punches: rawPunches,
  });
  if (!result.authorized) {
    return json({ error: "unknown_device" }, 401);
  }
  return json(
    {
      ok: true,
      accepted: result.accepted,
      duplicates: result.duplicates,
      rejected: result.rejected,
    },
    200,
  );
});

http.route({
  path: "/integrations/essl/punch",
  method: "POST",
  handler: esslPunch,
});

export default http;
