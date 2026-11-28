/**
 * eSSL biometric terminals mounted in school vehicles.
 *
 * A terminal — or the small middleware that fronts a fleet — authenticates with
 * a per-device ingest token and POSTs punches to `/integrations/essl/punch`.
 * Only the SHA-256 hash of that token is stored, so a database copy cannot be
 * replayed against the endpoint.
 *
 * A punch is matched to a student by admission number and to that student's
 * active transport assignment, then appended to the same `transportBoardings`
 * ledger the driver app writes to. The driver therefore sees one timeline, with
 * the location attached, whoever captured the event.
 *
 * Device contract, deliberately small:
 *   direction is required: "in" = boarded, "out" = dropped.
 *   timestamp is an ISO string or epoch milliseconds.
 *   the trip date is the school's local calendar date for that timestamp.
 */

import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import {
  assertTenantWritable,
  auditSchool,
  localDate,
  oneOf,
  schoolContext,
  text,
} from "./lib/school";
import { generateToken, hashToken } from "./lib/tokens";

const DEVICE_STATUSES = ["active", "disabled"] as const;
const MAX_PUNCHES_PER_PUSH = 200;

function punchTime(value: unknown): number | null {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Date.parse(value)
        : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export const esslDevices = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    const school = context.school;
    const devices = await ctx.db
      .query("transportEsslDevices")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const vehicles = await ctx.db
      .query("transportVehicles")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const routes = await ctx.db
      .query("transportRoutes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const vehicleName = new Map(
      vehicles.map((row) => [row._id, row.label ?? row.registrationNumber]),
    );
    const routeName = new Map(routes.map((row) => [row._id, row.name]));

    return {
      devices: devices
        .map((row) => ({
          id: row._id,
          serial: row.serial,
          label: row.label,
          status: row.status,
          vehicleName: row.vehicleId
            ? (vehicleName.get(row.vehicleId) ?? null)
            : null,
          routeName: row.routeId ? (routeName.get(row.routeId) ?? null) : null,
          tokenHint: row.tokenHint,
          lastPunchAt: row.lastPunchAt ?? null,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      vehicles: vehicles
        .filter((row) => row.status === "active")
        .map((row) => ({
          id: row._id,
          name: row.label ?? row.registrationNumber,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      routes: routes
        .filter((row) => row.status === "active")
        .map((row) => ({ id: row._id, name: row.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      ingestPath: "/integrations/essl/punch",
    };
  },
});

export const registerEsslDevice = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    serial: v.string(),
    label: v.string(),
    vehicleId: v.optional(v.id("transportVehicles")),
    routeId: v.optional(v.id("transportRoutes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const serial = text(args.serial, "Device serial", 2, 64);
    const label = text(args.label, "Label", 2, 80);

    const existing = await ctx.db
      .query("transportEsslDevices")
      .withIndex("by_serial", (q) =>
        q.eq("schoolId", school._id).eq("serial", serial),
      )
      .first();
    if (existing) {
      appFieldErrors({
        serial: "A device with this serial is already registered.",
      });
    }

    if (args.vehicleId) {
      const vehicle = await ctx.db.get(args.vehicleId);
      if (!vehicle || vehicle.schoolId !== school._id) {
        appFieldErrors({ vehicleId: "Choose a vehicle from this school." });
      }
    }
    if (args.routeId) {
      const route = await ctx.db.get(args.routeId);
      if (!route || route.schoolId !== school._id) {
        appFieldErrors({ routeId: "Choose a route from this school." });
      }
    }

    const token = generateToken();
    const now = Date.now();
    const deviceId = await ctx.db.insert("transportEsslDevices", {
      organizationId: school.organizationId,
      schoolId: school._id,
      serial,
      label,
      ...(args.vehicleId ? { vehicleId: args.vehicleId } : {}),
      ...(args.routeId ? { routeId: args.routeId } : {}),
      status: "active",
      tokenHash: hashToken(token),
      tokenHint: `${token.slice(0, 4)}…${token.slice(-4)}`,
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.essl_device_registered",
      resourceType: "transport_essl_device",
      resourceId: deviceId,
      metadata: { serial, label, vehicleId: args.vehicleId ?? null },
    });
    // The plaintext token is returned exactly once, at registration.
    return { deviceId, token };
  },
});

export const rotateEsslDeviceToken = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    deviceId: v.id("transportEsslDevices"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const device = await ctx.db.get(args.deviceId);
    if (!device || device.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That device is not available.");
    }
    const token = generateToken();
    await ctx.db.patch(device._id, {
      tokenHash: hashToken(token),
      tokenHint: `${token.slice(0, 4)}…${token.slice(-4)}`,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "transport.essl_token_rotated",
      resourceType: "transport_essl_device",
      resourceId: device._id,
      metadata: { serial: device.serial },
    });
    return { token };
  },
});

export const setEsslDeviceStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    deviceId: v.id("transportEsslDevices"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const status = oneOf(args.status, DEVICE_STATUSES, "Status");
    const device = await ctx.db.get(args.deviceId);
    if (!device || device.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That device is not available.");
    }
    await ctx.db.patch(device._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action: "transport.essl_device_status_changed",
      resourceType: "transport_essl_device",
      resourceId: device._id,
      metadata: { serial: device.serial, status },
    });
    return { status };
  },
});

/**
 * Applies one device push. Everything about the payload is validated here — the
 * HTTP route only checks the bearer token, the JSON shape and the serial — so
 * there is exactly one place that decides what a punch means.
 *
 * Unknown or disabled devices get `authorized: false` instead of an exception,
 * so the endpoint can answer 401 without leaking why. Repeats are idempotent
 * per (serial, person, timestamp, direction).
 */
export const ingestPush = internalMutation({
  args: {
    serial: v.string(),
    token: v.string(),
    punches: v.array(v.any()),
  },
  handler: async (ctx, args) => {
    const empty = {
      authorized: false as const,
      accepted: 0,
      duplicates: 0,
      rejected: [] as { personCode: string; reason: string }[],
    };
    const device = await ctx.db
      .query("transportEsslDevices")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", hashToken(args.token)))
      .first();
    if (!device || device.status !== "active" || device.serial !== args.serial) {
      return empty;
    }

    const school = await ctx.db.get(device.schoolId);
    const now = Date.now();
    let accepted = 0;
    let duplicates = 0;
    const rejected: { personCode: string; reason: string }[] = [];

    for (const raw of args.punches.slice(0, MAX_PUNCHES_PER_PUSH)) {
      const punch =
        typeof raw === "object" && raw !== null
          ? (raw as Record<string, unknown>)
          : {};
      const personCode =
        typeof punch.personCode === "string" ? punch.personCode.trim() : "";
      if (!personCode) {
        rejected.push({ personCode: "", reason: "Missing personCode." });
        continue;
      }
      const punchedAt = punchTime(punch.timestamp);
      if (punchedAt === null) {
        rejected.push({
          personCode,
          reason: "timestamp must be an ISO date or epoch milliseconds.",
        });
        continue;
      }
      if (punch.direction !== "in" && punch.direction !== "out") {
        rejected.push({
          personCode,
          reason: 'direction must be "in" (boarding) or "out" (drop-off).',
        });
        continue;
      }
      const status = punch.direction === "out" ? "dropped" : "boarded";
      const tripDirection = punch.direction === "out" ? "dropoff" : "pickup";

      const student = await ctx.db
        .query("students")
        .withIndex("by_school_admission_number", (q) =>
          q.eq("schoolId", device.schoolId).eq("admissionNumber", personCode),
        )
        .first();
      if (!student) {
        rejected.push({
          personCode,
          reason: "No student with that admission number.",
        });
        continue;
      }

      const assignments = (
        await ctx.db
          .query("transportStudentAssignments")
          .withIndex("by_student", (q) => q.eq("studentId", student._id))
          .collect()
      ).filter((row) => row.status === "active");
      const assignment =
        assignments.find((row) => row.direction === tripDirection) ??
        assignments[0];
      if (!assignment) {
        rejected.push({
          personCode,
          reason: "Student has no active transport assignment.",
        });
        continue;
      }
      if (device.routeId && device.routeId !== assignment.routeId) {
        rejected.push({
          personCode,
          reason: "Student is not on this device's route.",
        });
        continue;
      }

      const date = localDate(punchedAt, school?.timezone);
      const trips = await ctx.db
        .query("transportTrips")
        .withIndex("by_route_date", (q) =>
          q
            .eq("schoolId", device.schoolId)
            .eq("routeId", assignment.routeId)
            .eq("date", date),
        )
        .collect();
      let session = trips.find((row) => row.direction === tripDirection) ?? null;
      if (!session) {
        const tripId = await ctx.db.insert("transportTrips", {
          organizationId: device.organizationId,
          schoolId: device.schoolId,
          routeId: assignment.routeId,
          date,
          direction: tripDirection,
          status: "open",
          createdAt: now,
          updatedAt: now,
        });
        session = await ctx.db.get(tripId);
      }
      if (!session) continue;

      const externalRef = `${device.serial}:${personCode}:${punchedAt}:${status}`;
      const events = await ctx.db
        .query("transportBoardings")
        .withIndex("by_trip", (q) => q.eq("tripId", session._id))
        .collect();
      if (events.some((row) => row.externalRef === externalRef)) {
        duplicates += 1;
        continue;
      }

      // The punch may carry its own fix; otherwise fall back to the last
      // position reported for this vehicle.
      let latitude =
        typeof punch.latitude === "number" ? punch.latitude : undefined;
      let longitude =
        typeof punch.longitude === "number" ? punch.longitude : undefined;
      if (
        (latitude === undefined || longitude === undefined) &&
        device.vehicleId
      ) {
        const last = await ctx.db
          .query("transportVehicleLocations")
          .withIndex("by_vehicle", (q) => q.eq("vehicleId", device.vehicleId!))
          .order("desc")
          .take(1);
        latitude = latitude ?? last[0]?.latitude;
        longitude = longitude ?? last[0]?.longitude;
      }

      await ctx.db.insert("transportBoardings", {
        organizationId: device.organizationId,
        schoolId: device.schoolId,
        tripId: session._id,
        routeId: assignment.routeId,
        assignmentId: assignment._id,
        studentId: student._id,
        stopId: assignment.stopId,
        status,
        ...(latitude !== undefined ? { latitude } : {}),
        ...(longitude !== undefined ? { longitude } : {}),
        source: "essl",
        deviceId: device._id,
        externalRef,
        recordedAt: punchedAt,
        createdAt: now,
      });
      accepted += 1;
    }

    const lastPunchAt = args.punches
      .slice(0, MAX_PUNCHES_PER_PUSH)
      .reduce<number>((latest, raw) => {
        const at = punchTime((raw as Record<string, unknown>)?.timestamp);
        return at !== null && at > latest ? at : latest;
      }, device.lastPunchAt ?? 0);
    await ctx.db.patch(device._id, {
      lastSeenAt: now,
      ...(lastPunchAt > 0 ? { lastPunchAt } : {}),
      updatedAt: now,
    });

    return { authorized: true as const, accepted, duplicates, rejected };
  },
});
