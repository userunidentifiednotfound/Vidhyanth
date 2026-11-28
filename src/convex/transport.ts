/**
 * Phase 7 — transport routes, vehicles, personnel and student assignments.
 *
 * All records are school-owned. Capacity checks read the configured route
 * capacity and the active assigned vehicle's capacity; duplicate active
 * assignments (student direction overlaps, the same vehicle or the same driver
 * on two routes) are rejected inside the mutation transaction. Personnel are
 * referenced through existing staff memberships — no separate driver records
 * with personal data are stored.
 *
 * Phase 17 adds real tracking on top of the same records: the assigned driver
 * publishes the vehicle's position from their phone, records boarding and
 * drop-off per student, and eSSL biometric terminals push punches into the same
 * boarding ledger through the authenticated HTTP endpoint in `essl.ts`.
 */

import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx, mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import { requireEntitlement } from "./lib/subscription";
import {
  assertTenantWritable,
  auditSchool,
  day,
  localDate,
  oneOf,
  optionalText,
  paginate,
  schoolContext,
  text,
  type SchoolContext,
} from "./lib/school";

type DbCtx = QueryCtx | MutationCtx;

const DAY_MS = 24 * 60 * 60 * 1000;

const VEHICLE_TYPES = ["bus", "van", "car", "other"] as const;
const DIRECTIONS = ["pickup", "dropoff", "both"] as const;
const TRIP_DIRECTIONS = ["pickup", "dropoff"] as const;
const ATTENDANCE_STATUSES = ["present", "absent", "late", "leave"] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Optional WGS-84 coordinate, rejected when out of range. */
function optionalCoordinate(
  value: number | undefined,
  label: "Latitude" | "Longitude",
): number | undefined {
  if (value === undefined) return undefined;
  const limit = label === "Latitude" ? 90 : 180;
  if (!Number.isFinite(value) || value < -limit || value > limit) {
    throw appError(
      "VALIDATION",
      `${label} must be a number between -${limit} and ${limit}.`,
    );
  }
  return value;
}

function dateString(value: string, label: string): string {
  if (!DATE_RE.test(value)) {
    throw appError("VALIDATION", `${label} must be formatted as YYYY-MM-DD.`);
  }
  const [y, m, d] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    throw appError("VALIDATION", `${label} is not a real calendar date.`);
  }
  return value;
}

async function requireRouteInSchool(
  ctx: DbCtx,
  school: Doc<"schools">,
  routeId: Id<"transportRoutes">,
): Promise<Doc<"transportRoutes">> {
  const route = await ctx.db.get(routeId);
  if (!route || route.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That route is not available.");
  }
  return route;
}

async function requireVehicleInSchool(
  ctx: DbCtx,
  school: Doc<"schools">,
  vehicleId: Id<"transportVehicles">,
): Promise<Doc<"transportVehicles">> {
  const vehicle = await ctx.db.get(vehicleId);
  if (!vehicle || vehicle.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That vehicle is not available.");
  }
  return vehicle;
}

/** Resolves a staff display name from an existing membership. */
async function memberNameOf(
  ctx: DbCtx,
  membershipId: Id<"memberships">,
): Promise<string> {
  const membership = await ctx.db.get(membershipId);
  if (!membership) return "Unknown staff";
  const user = await ctx.db.get(membership.userId);
  return user?.name ?? user?.email ?? "Staff member";
}

/** Active staff membership covering this school (school-scoped or org-wide). */
async function requireStaffOfSchool(
  ctx: DbCtx,
  school: Doc<"schools">,
  membershipId: Id<"memberships">,
): Promise<Doc<"memberships">> {
  const membership = await ctx.db.get(membershipId);
  if (!membership || membership.status !== "active") {
    throw appError("NOT_FOUND", "That staff membership is not available.");
  }
  const schoolScoped =
    membership.schoolId === school._id ||
    (membership.schoolId === undefined &&
      membership.organizationId === school.organizationId &&
      membership.scope !== "platform");
  if (!schoolScoped) {
    throw appError("FORBIDDEN", "That staff member does not belong to this school.");
  }
  return membership;
}

async function activeRouteVehicleOf(
  ctx: DbCtx,
  routeId: Id<"transportRoutes">,
): Promise<Doc<"transportRouteVehicles"> | null> {
  const rows = await ctx.db
    .query("transportRouteVehicles")
    .withIndex("by_route", (q) => q.eq("routeId", routeId))
    .collect();
  return rows.find((row) => row.status === "active") ?? null;
}

/** The configured capacity ceiling for new student assignments on a route. */
async function routeCapacityOf(
  ctx: DbCtx,
  route: Doc<"transportRoutes">,
): Promise<{ capacity: number | null; source: "route" | "vehicle" | null }> {
  let capacity: number | null = route.capacity ?? null;
  let source: "route" | "vehicle" | null = capacity !== null ? "route" : null;
  const routeVehicle = await activeRouteVehicleOf(ctx, route._id);
  if (routeVehicle) {
    const vehicle = await ctx.db.get(routeVehicle.vehicleId);
    if (vehicle && vehicle.status === "active") {
      if (capacity === null || vehicle.capacity < capacity) {
        capacity = vehicle.capacity;
        source = "vehicle";
      }
    }
  }
  return { capacity, source };
}

async function activeStudentAssignmentsOf(
  ctx: DbCtx,
  routeId: Id<"transportRoutes">,
): Promise<Doc<"transportStudentAssignments">[]> {
  const rows = await ctx.db
    .query("transportStudentAssignments")
    .withIndex("by_route", (q) => q.eq("routeId", routeId))
    .collect();
  return rows.filter((row) => row.status === "active");
}

function directionsOverlap(left: string, right: string): boolean {
  if (left === "both" || right === "both") return true;
  return left === right;
}

/* -------------------------------------------------------------------------- */
/* Dashboard                                                                   */
/* -------------------------------------------------------------------------- */

export const transportDashboard = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const now = Date.now();

    const routes = await ctx.db
      .query("transportRoutes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const vehicles = await ctx.db
      .query("transportVehicles")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const assignments = await ctx.db
      .query("transportStudentAssignments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const activeAssignments = assignments.filter(
      (row) => row.status === "active",
    );

    const documentThreshold = now + 30 * DAY_MS;
    const expiringDocuments = vehicles
      .filter((vehicle) => vehicle.status !== "retired")
      .flatMap((vehicle) => {
        const flags: { vehicleId: Id<"transportVehicles">; kind: string; expiry: number }[] = [];
        if (vehicle.insuranceExpiry && vehicle.insuranceExpiry <= documentThreshold) {
          flags.push({ vehicleId: vehicle._id, kind: "insurance", expiry: vehicle.insuranceExpiry });
        }
        if (vehicle.fitnessExpiry && vehicle.fitnessExpiry <= documentThreshold) {
          flags.push({ vehicleId: vehicle._id, kind: "fitness", expiry: vehicle.fitnessExpiry });
        }
        if (vehicle.permitExpiry && vehicle.permitExpiry <= documentThreshold) {
          flags.push({ vehicleId: vehicle._id, kind: "permit", expiry: vehicle.permitExpiry });
        }
        if (vehicle.nextServiceDueAt && vehicle.nextServiceDueAt <= documentThreshold) {
          flags.push({ vehicleId: vehicle._id, kind: "service", expiry: vehicle.nextServiceDueAt });
        }
        return flags;
      })
      .sort((a, b) => a.expiry - b.expiry)
      .slice(0, 12);

    const today = new Date().toISOString().slice(0, 10);
    const trips = await ctx.db
      .query("transportTrips")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const registrations = new Map(vehicles.map((row) => [row._id, row.registrationNumber]));

    return {
      counts: {
        routesActive: routes.filter((row) => row.status === "active").length,
        vehiclesActive: vehicles.filter((row) => row.status === "active").length,
        vehiclesMaintenance: vehicles.filter((row) => row.status === "maintenance")
          .length,
        activeAssignments: activeAssignments.length,
        tripsToday: trips.filter((row) => row.date === today).length,
      },
      expiringDocuments: expiringDocuments.map((flag) => ({
        vehicleId: flag.vehicleId,
        registrationNumber: registrations.get(flag.vehicleId) ?? "—",
        kind: flag.kind,
        expiry: flag.expiry,
        expired: flag.expiry < now,
      })),
      trips: [...trips]
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 8)
        .map((row) => ({
          tripId: row._id,
          routeId: row.routeId,
          routeName: routes.find((route) => route._id === row.routeId)?.name ?? "Unknown route",
          date: row.date,
          direction: row.direction,
          status: row.status,
        })),
      can: {
        manage: context.permissions.has("transport.manage"),
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Routes                                                                      */
/* -------------------------------------------------------------------------- */

export const transportRoutes = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const routes = await ctx.db
      .query("transportRoutes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const filtered = routes.filter(
      (row) => !args.status || args.status === "all" || row.status === args.status,
    );
    filtered.sort((a, b) => a.name.localeCompare(b.name));

    const items = [];
    for (const route of filtered) {
      const stops = await ctx.db
        .query("transportStops")
        .withIndex("by_route", (q) => q.eq("routeId", route._id))
        .collect();
      const assignments = await activeStudentAssignmentsOf(ctx, route._id);
      const routeVehicle = await activeRouteVehicleOf(ctx, route._id);
      const vehicle = routeVehicle
        ? await ctx.db.get(routeVehicle.vehicleId)
        : null;
      const { capacity } = await routeCapacityOf(ctx, route);
      items.push({
        id: route._id,
        name: route.name,
        code: route.code ?? null,
        description: route.description ?? null,
        status: route.status,
        capacity,
        stopCount: stops.length,
        assignedStudents: assignments.length,
        vehicleLabel: vehicle
          ? `${vehicle.registrationNumber}${vehicle.label ? ` · ${vehicle.label}` : ""}`
          : null,
        updatedAt: route.updatedAt,
      });
    }

    return {
      items,
      can: {
        manage: context.permissions.has("transport.manage"),
      },
    };
  },
});

export const transportRouteDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const route = await requireRouteInSchool(ctx, school, args.routeId);

    const stops = await ctx.db
      .query("transportStops")
      .withIndex("by_route", (q) => q.eq("routeId", route._id))
      .collect();
    stops.sort((a, b) => a.sequence - b.sequence);

    const routeVehicles = await ctx.db
      .query("transportRouteVehicles")
      .withIndex("by_route", (q) => q.eq("routeId", route._id))
      .collect();
    const vehicles = await ctx.db
      .query("transportVehicles")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const vehicleById = new Map(vehicles.map((row) => [row._id, row]));

    const routeVehicleRows = [];
    for (const assignment of [...routeVehicles].sort(
      (a, b) => b.createdAt - a.createdAt,
    )) {
      const vehicle = vehicleById.get(assignment.vehicleId);
      routeVehicleRows.push({
        id: assignment._id,
        vehicleId: assignment.vehicleId,
        registrationNumber: vehicle?.registrationNumber ?? "Unknown vehicle",
        vehicleLabel: vehicle?.label ?? null,
        status: assignment.status,
        driverName: assignment.driverMembershipId
          ? await memberNameOf(ctx, assignment.driverMembershipId)
          : null,
        attendantName: assignment.attendantMembershipId
          ? await memberNameOf(ctx, assignment.attendantMembershipId)
          : null,
        validFrom: assignment.validFrom ?? null,
        validTo: assignment.validTo ?? null,
      });
    }

    const assignments = await activeStudentAssignmentsOf(ctx, route._id);
    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const studentById = new Map(students.map((row) => [row._id, row]));
    const stopById = new Map(stops.map((row) => [row._id, row]));

    const roster = assignments
      .map((assignment) => {
        const student = studentById.get(assignment.studentId);
        const stop = stopById.get(assignment.stopId);
        return {
          assignmentId: assignment._id,
          studentId: assignment.studentId,
          studentName: student
            ? `${student.firstName} ${student.lastName}`
            : "Unknown student",
          admissionNumber: student?.admissionNumber ?? "—",
          direction: assignment.direction,
          stopName: stop?.name ?? "Unknown stop",
          effectiveFrom: assignment.effectiveFrom,
        };
      })
      .sort(
        (a, b) =>
          a.stopName.localeCompare(b.stopName) ||
          a.studentName.localeCompare(b.studentName),
      );

    const { capacity, source } = await routeCapacityOf(ctx, route);

    return {
      route: {
        id: route._id,
        name: route.name,
        code: route.code ?? null,
        description: route.description ?? null,
        status: route.status,
        capacity,
        capacitySource: source,
        createdAt: route.createdAt,
      },
      stops: stops.map((stop) => ({
        id: stop._id,
        name: stop.name,
        sequence: stop.sequence,
        pickupTimeMinutes: stop.pickupTimeMinutes ?? null,
        dropTimeMinutes: stop.dropTimeMinutes ?? null,
        address: stop.address ?? null,
        latitude: stop.latitude ?? null,
        longitude: stop.longitude ?? null,
      })),
      routeVehicles: routeVehicleRows,
      roster,
      assignedCount: assignments.length,
      can: {
        manage: context.permissions.has("transport.manage"),
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Vehicles                                                                    */
/* -------------------------------------------------------------------------- */

export const transportVehicles = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const now = Date.now();
    const search = (args.search ?? "").trim().toLowerCase();
    const rows = await ctx.db
      .query("transportVehicles")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const filtered = rows.filter((row) => {
      if (args.status && args.status !== "all" && row.status !== args.status) {
        return false;
      }
      if (!search) return true;
      return `${row.registrationNumber} ${row.label ?? ""}`.toLowerCase().includes(search);
    });
    filtered.sort((a, b) => a.registrationNumber.localeCompare(b.registrationNumber));

    const items = [];
    for (const vehicle of filtered) {
      const routeAssignments = await ctx.db
        .query("transportRouteVehicles")
        .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
        .collect();
      const active = routeAssignments.find((row) => row.status === "active");
      const route = active ? await ctx.db.get(active.routeId) : null;
      const maintenance = await ctx.db
        .query("transportMaintenance")
        .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
        .collect();
      const documentsExpired =
        (vehicle.insuranceExpiry !== undefined && vehicle.insuranceExpiry < now) ||
        (vehicle.fitnessExpiry !== undefined && vehicle.fitnessExpiry < now) ||
        (vehicle.permitExpiry !== undefined && vehicle.permitExpiry < now);
      items.push({
        id: vehicle._id,
        registrationNumber: vehicle.registrationNumber,
        label: vehicle.label ?? null,
        vehicleType: vehicle.vehicleType,
        capacity: vehicle.capacity,
        status: vehicle.status,
        assignedRouteName: route?.name ?? null,
        maintenanceCount: maintenance.length,
        lastServicedAt: vehicle.lastServicedAt ?? null,
        nextServiceDueAt: vehicle.nextServiceDueAt ?? null,
        documentsExpired,
        updatedAt: vehicle.updatedAt,
      });
    }

    return {
      items,
      can: {
        manage: context.permissions.has("transport.manage"),
      },
    };
  },
});

export const transportVehicle = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    vehicleId: v.id("transportVehicles"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const vehicle = await requireVehicleInSchool(ctx, school, args.vehicleId);

    const routeAssignments = await ctx.db
      .query("transportRouteVehicles")
      .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
      .collect();
    const routeRows = [];
    for (const assignment of [...routeAssignments].sort(
      (a, b) => b.createdAt - a.createdAt,
    )) {
      const route = await ctx.db.get(assignment.routeId);
      routeRows.push({
        id: assignment._id,
        routeId: assignment.routeId,
        routeName: route?.name ?? "Unknown route",
        status: assignment.status,
        driverName: assignment.driverMembershipId
          ? await memberNameOf(ctx, assignment.driverMembershipId)
          : null,
        attendantName: assignment.attendantMembershipId
          ? await memberNameOf(ctx, assignment.attendantMembershipId)
          : null,
      });
    }

    const maintenance = await ctx.db
      .query("transportMaintenance")
      .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
      .collect();
    maintenance.sort((a, b) => b.servicedAt - a.servicedAt);

    return {
      vehicle: {
        id: vehicle._id,
        registrationNumber: vehicle.registrationNumber,
        label: vehicle.label ?? null,
        vehicleType: vehicle.vehicleType,
        capacity: vehicle.capacity,
        status: vehicle.status,
        insuranceExpiry: vehicle.insuranceExpiry ?? null,
        fitnessExpiry: vehicle.fitnessExpiry ?? null,
        permitExpiry: vehicle.permitExpiry ?? null,
        lastServicedAt: vehicle.lastServicedAt ?? null,
        nextServiceDueAt: vehicle.nextServiceDueAt ?? null,
        notes: vehicle.notes ?? null,
      },
      routeAssignments: routeRows,
      maintenance: maintenance.map((row) => ({
        id: row._id,
        description: row.description,
        servicedAt: row.servicedAt,
        costMinor: row.costMinor ?? null,
        vendor: row.vendor ?? null,
        nextDueAt: row.nextDueAt ?? null,
      })),
      can: {
        manage: context.permissions.has("transport.manage"),
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Student assignments                                                         */
/* -------------------------------------------------------------------------- */

export const transportStudents = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.optional(v.id("transportRoutes")),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const statusFilter = args.status ?? "all";
    const rows = await ctx.db
      .query("transportStudentAssignments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const routes = await ctx.db
      .query("transportRoutes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const routeNames = new Map(routes.map((row) => [row._id, row.name]));
    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const studentNames = new Map(
      students.map((row) => [
        row._id,
        { name: `${row.firstName} ${row.lastName}`, admissionNumber: row.admissionNumber },
      ]),
    );
    const search = (args.search ?? "").trim().toLowerCase();

    const filtered = rows.filter((row) => {
      if (row.status !== "ended" && statusFilter === "ended") return false;
      if (statusFilter === "active" && row.status !== "active") return false;
      if (args.routeId && row.routeId !== args.routeId) return false;
      if (!search) return true;
      const student = studentNames.get(row.studentId);
      return `${student?.name ?? ""} ${student?.admissionNumber ?? ""}`
        .toLowerCase()
        .includes(search);
    });
    filtered.sort((a, b) => b.createdAt - a.createdAt);
    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    const stopNames = new Map<string, string>();
    for (const row of page.items) {
      if (stopNames.has(String(row.stopId))) continue;
      const stop = await ctx.db.get(row.stopId);
      stopNames.set(String(row.stopId), stop?.name ?? "Unknown stop");
    }

    return {
      ...page,
      items: page.items.map((row) => ({
        id: row._id,
        studentId: row.studentId,
        studentName: studentNames.get(row.studentId)?.name ?? "Unknown student",
        admissionNumber: studentNames.get(row.studentId)?.admissionNumber ?? "—",
        routeId: row.routeId,
        routeName: routeNames.get(row.routeId) ?? "Unknown route",
        stopId: row.stopId,
        stopName: stopNames.get(String(row.stopId)) ?? "Unknown stop",
        direction: row.direction,
        status: row.status,
        effectiveFrom: row.effectiveFrom,
        effectiveTo: row.effectiveTo ?? null,
        endedAt: row.endedAt ?? null,
      })),
      can: {
        manage: context.permissions.has("transport.manage"),
      },
    };
  },
});

/** Lightweight picker of active students for assignment dialogs. */
export const transportStudentPicker = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    const school = context.school;
    const search = (args.search ?? "").trim().toLowerCase();
    if (!search) return { students: [] };
    const rows = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const matches = rows
      .filter(
        (row) =>
          row.status === "active" &&
          `${row.firstName} ${row.lastName} ${row.admissionNumber}`
            .toLowerCase()
            .includes(search),
      )
      .slice(0, 20)
      .map((row) => ({
        studentId: row._id,
        name: `${row.firstName} ${row.lastName}`,
        admissionNumber: row.admissionNumber,
      }));
    return { students: matches };
  },
});

/* -------------------------------------------------------------------------- */
/* Trips and transport attendance                                              */
/* -------------------------------------------------------------------------- */

async function tripSessionFor(
  ctx: DbCtx,
  schoolId: Id<"schools">,
  routeId: Id<"transportRoutes">,
  date: string,
  direction: string,
): Promise<Doc<"transportTrips"> | null> {
  const rows = await ctx.db
    .query("transportTrips")
    .withIndex("by_route_date", (q) =>
      q.eq("schoolId", schoolId).eq("routeId", routeId).eq("date", date),
    )
    .collect();
  return rows.find((row) => row.direction === direction) ?? null;
}

export const transportTrip = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    date: v.string(),
    direction: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const date = dateString(args.date, "Date");
    const direction = oneOf(args.direction, TRIP_DIRECTIONS, "Direction");
    const route = await requireRouteInSchool(ctx, school, args.routeId);

    const session = await tripSessionFor(
      ctx,
      school._id,
      route._id,
      date,
      direction,
    );
    const assignments = await activeStudentAssignmentsOf(ctx, route._id);
    const eligible = assignments.filter(
      (row) => row.direction === "both" || row.direction === direction,
    );

    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const studentById = new Map(students.map((row) => [row._id, row]));
    const stops = await ctx.db
      .query("transportStops")
      .withIndex("by_route", (q) => q.eq("routeId", route._id))
      .collect();
    const stopById = new Map(stops.map((row) => [row._id, row]));

    const attendanceRows = session
      ? await ctx.db
          .query("transportTripAttendance")
          .withIndex("by_trip", (q) => q.eq("tripId", session._id))
          .collect()
      : [];
    const attendanceByAssignment = new Map(
      attendanceRows.map((row) => [row.assignmentId, row]),
    );

    const canManage = context.permissions.has("transport.manage");
    const editable =
      canManage && date <= new Date().toISOString().slice(0, 10) &&
      session?.status !== "finalized";

    return {
      date,
      direction,
      routeName: route.name,
      sessionStatus: session?.status ?? "none",
      finalizedAt: session?.finalizedAt ?? null,
      editable,
      students: eligible
        .map((assignment) => {
          const student = studentById.get(assignment.studentId);
          const record = attendanceByAssignment.get(assignment._id);
          return {
            assignmentId: assignment._id,
            studentId: assignment.studentId,
            studentName: student
              ? `${student.firstName} ${student.lastName}`
              : "Unknown student",
            admissionNumber: student?.admissionNumber ?? "—",
            stopName: stopById.get(assignment.stopId)?.name ?? "Unknown stop",
            status: record?.status ?? null,
            notes: record?.notes ?? null,
          };
        })
        .sort((a, b) => a.stopName.localeCompare(b.stopName) || a.studentName.localeCompare(b.studentName)),
    };
  },
});

export const transportTripHistory = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.optional(v.id("transportRoutes")),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const rows = await ctx.db
      .query("transportTrips")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const filtered = rows.filter(
      (row) => !args.routeId || row.routeId === args.routeId,
    );
    filtered.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    const routes = await ctx.db
      .query("transportRoutes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const routeNames = new Map(routes.map((row) => [row._id, row.name]));

    const items = [];
    for (const trip of page.items) {
      const records = await ctx.db
        .query("transportTripAttendance")
        .withIndex("by_trip", (q) => q.eq("tripId", trip._id))
        .collect();
      items.push({
        id: trip._id,
        routeId: trip.routeId,
        routeName: routeNames.get(trip.routeId) ?? "Unknown route",
        date: trip.date,
        direction: trip.direction,
        status: trip.status,
        presentCount: records.filter(
          (row) => row.status === "present" || row.status === "late",
        ).length,
        absentCount: records.filter((row) => row.status === "absent").length,
        recordedCount: records.length,
      });
    }
    return { ...page, items };
  },
});

/* -------------------------------------------------------------------------- */
/* Reports                                                                     */
/* -------------------------------------------------------------------------- */

export const transportReports = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.read",
    );
    const school = context.school;
    const routes = await ctx.db
      .query("transportRoutes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const vehicles = await ctx.db
      .query("transportVehicles")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const assignments = await ctx.db
      .query("transportStudentAssignments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const activeAssignments = assignments.filter(
      (row) => row.status === "active",
    );
    const routeVehicles = await ctx.db
      .query("transportRouteVehicles")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const routeUtilization = [];
    for (const route of routes.filter((row) => row.status === "active")) {
      const count = activeAssignments.filter(
        (row) => row.routeId === route._id,
      ).length;
      const { capacity, source } = await routeCapacityOf(ctx, route);
      routeUtilization.push({
        routeId: route._id,
        routeName: route.name,
        assigned: count,
        capacity,
        capacitySource: source,
        full: capacity !== null && count >= capacity,
        utilizationBp:
          capacity && capacity > 0 ? Math.round((count / capacity) * 10000) : null,
      });
    }
    routeUtilization.sort((a, b) => b.assigned - a.assigned);

    const vehicleUtilization = vehicles.map((vehicle) => {
      const assignment = routeVehicles.find(
        (row) => row.vehicleId === vehicle._id && row.status === "active",
      );
      const route = assignment
        ? routes.find((row) => row._id === assignment.routeId)
        : null;
      const riders = route
        ? activeAssignments.filter((row) => row.routeId === route._id).length
        : 0;
      return {
        vehicleId: vehicle._id,
        registrationNumber: vehicle.registrationNumber,
        label: vehicle.label ?? null,
        status: vehicle.status,
        capacity: vehicle.capacity,
        routeName: route?.name ?? null,
        riders,
        utilizationBp:
          vehicle.capacity > 0 ? Math.round((riders / vehicle.capacity) * 10000) : null,
      };
    });

    return {
      routeUtilization,
      vehicleUtilization,
      totals: {
        routes: routes.filter((row) => row.status === "active").length,
        vehicles: vehicles.filter((row) => row.status === "active").length,
        activeAssignments: activeAssignments.length,
        endedAssignments: assignments.filter((row) => row.status === "ended")
          .length,
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Route, stop and vehicle management                                          */
/* -------------------------------------------------------------------------- */

function optionalMinutes(value: number | undefined, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 0 || value > 1439) {
    throw appError("VALIDATION", `${label} must be minutes from midnight (0–1439).`);
  }
  return value;
}

export const createTransportRoute = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.optional(v.string()),
    description: v.optional(v.string()),
    capacity: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    assertTenantWritable(context.organization, context.school);
    // Subscription entitlement: the plan must include the transport module.
    await requireEntitlement(ctx, args.organizationId, "transport");
    const school = context.school;
    const name = text(args.name, "Route name", 2, 120);
    const code = optionalText(args.code ?? "", "Route code", 24);
    const description = optionalText(args.description ?? "", "Description", 500);
    if (
      args.capacity !== undefined &&
      args.capacity !== null &&
      (!Number.isInteger(args.capacity) || args.capacity < 1 || args.capacity > 1000)
    ) {
      appFieldErrors({ capacity: "Capacity must be a whole number between 1 and 1000." });
    }
    const now = Date.now();
    const routeId = await ctx.db.insert("transportRoutes", {
      organizationId: school.organizationId,
      schoolId: school._id,
      name,
      ...(code ? { code } : {}),
      ...(description ? { description } : {}),
      ...(args.capacity !== undefined && args.capacity !== null
        ? { capacity: args.capacity }
        : {}),
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.route_created",
      resourceType: "transport_route",
      resourceId: routeId,
      metadata: { name, code: code ?? null },
    });
    return { routeId };
  },
});

export const updateTransportRoute = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    name: v.string(),
    code: v.optional(v.string()),
    description: v.optional(v.string()),
    capacity: v.optional(v.union(v.number(), v.null())),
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
    const route = await requireRouteInSchool(ctx, school, args.routeId);
    const name = text(args.name, "Route name", 2, 120);
    const code = optionalText(args.code ?? "", "Route code", 24);
    const description = optionalText(args.description ?? "", "Description", 500);
    if (
      args.capacity !== undefined &&
      args.capacity !== null &&
      (!Number.isInteger(args.capacity) || args.capacity < 1 || args.capacity > 1000)
    ) {
      appFieldErrors({ capacity: "Capacity must be a whole number between 1 and 1000." });
    }
    if (args.capacity !== undefined && args.capacity !== null) {
      const active = await activeStudentAssignmentsOf(ctx, route._id);
      if (active.length > args.capacity) {
        appFieldErrors({
          capacity: `Capacity cannot be below the ${active.length} students already assigned.`,
        });
      }
    }
    await ctx.db.patch(route._id, {
      name,
      code: code ?? undefined,
      description: description ?? undefined,
      ...(args.capacity !== undefined
        ? { capacity: args.capacity === null ? undefined : args.capacity }
        : {}),
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "transport.route_updated",
      resourceType: "transport_route",
      resourceId: route._id,
      metadata: { name, capacity: args.capacity ?? null },
    });
    return { routeId: route._id };
  },
});

export const setTransportRouteStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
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
    const school = context.school;
    const route = await requireRouteInSchool(ctx, school, args.routeId);
    const status = oneOf(args.status, ["active", "archived"] as const, "Status");
    if (status === "archived") {
      const active = await activeStudentAssignmentsOf(ctx, route._id);
      if (active.length > 0) {
        throw appError(
          "CONFLICT",
          `End the ${active.length} active student assignment(s) before archiving this route.`,
        );
      }
      const routeVehicle = await activeRouteVehicleOf(ctx, route._id);
      if (routeVehicle) {
        throw appError(
          "CONFLICT",
          "Remove the vehicle from this route before archiving it.",
        );
      }
    }
    await ctx.db.patch(route._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action: "transport.route_status_changed",
      resourceType: "transport_route",
      resourceId: route._id,
      metadata: { from: route.status, to: status },
    });
    return { status };
  },
});

export const createTransportStop = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    name: v.string(),
    sequence: v.number(),
    pickupTimeMinutes: v.optional(v.number()),
    dropTimeMinutes: v.optional(v.number()),
    address: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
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
    const route = await requireRouteInSchool(ctx, school, args.routeId);
    if (route.status !== "active") {
      throw appError("CONFLICT", "Stops can only be added to active routes.");
    }
    const name = text(args.name, "Stop name", 2, 120);
    if (!Number.isInteger(args.sequence) || args.sequence < 1 || args.sequence > 999) {
      appFieldErrors({ sequence: "Sequence must be a whole number from 1." });
    }
    const existing = await ctx.db
      .query("transportStops")
      .withIndex("by_route", (q) => q.eq("routeId", route._id))
      .collect();
    if (existing.some((stop) => stop.sequence === args.sequence)) {
      appFieldErrors({
        sequence: `Another stop already uses position ${args.sequence} on this route.`,
      });
    }
    const pickupTimeMinutes = optionalMinutes(args.pickupTimeMinutes, "Pickup time");
    const dropTimeMinutes = optionalMinutes(args.dropTimeMinutes, "Drop time");
    const address = optionalText(args.address ?? "", "Address", 300);
    const latitude = optionalCoordinate(args.latitude, "Latitude");
    const longitude = optionalCoordinate(args.longitude, "Longitude");
    const now = Date.now();
    const stopId = await ctx.db.insert("transportStops", {
      organizationId: school.organizationId,
      schoolId: school._id,
      routeId: route._id,
      name,
      sequence: args.sequence,
      ...(pickupTimeMinutes !== undefined ? { pickupTimeMinutes } : {}),
      ...(dropTimeMinutes !== undefined ? { dropTimeMinutes } : {}),
      ...(address ? { address } : {}),
      ...(latitude !== undefined ? { latitude } : {}),
      ...(longitude !== undefined ? { longitude } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.stop_created",
      resourceType: "transport_stop",
      resourceId: stopId,
      metadata: { routeId: route._id, name, sequence: args.sequence },
    });
    return { stopId };
  },
});

export const updateTransportStop = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    stopId: v.id("transportStops"),
    name: v.string(),
    sequence: v.number(),
    pickupTimeMinutes: v.optional(v.number()),
    dropTimeMinutes: v.optional(v.number()),
    address: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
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
    const stop = await ctx.db.get(args.stopId);
    if (!stop || stop.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That stop is not available.");
    }
    const name = text(args.name, "Stop name", 2, 120);
    if (!Number.isInteger(args.sequence) || args.sequence < 1 || args.sequence > 999) {
      appFieldErrors({ sequence: "Sequence must be a whole number from 1." });
    }
    const siblings = await ctx.db
      .query("transportStops")
      .withIndex("by_route", (q) => q.eq("routeId", stop.routeId))
      .collect();
    if (
      siblings.some(
        (row) => row._id !== stop._id && row.sequence === args.sequence,
      )
    ) {
      appFieldErrors({
        sequence: `Another stop already uses position ${args.sequence} on this route.`,
      });
    }
    const pickupTimeMinutes = optionalMinutes(args.pickupTimeMinutes, "Pickup time");
    const dropTimeMinutes = optionalMinutes(args.dropTimeMinutes, "Drop time");
    const address = optionalText(args.address ?? "", "Address", 300);
    const latitude = optionalCoordinate(args.latitude, "Latitude");
    const longitude = optionalCoordinate(args.longitude, "Longitude");
    await ctx.db.patch(stop._id, {
      name,
      sequence: args.sequence,
      pickupTimeMinutes,
      dropTimeMinutes,
      address: address ?? undefined,
      latitude,
      longitude,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "transport.stop_updated",
      resourceType: "transport_stop",
      resourceId: stop._id,
      metadata: { routeId: stop.routeId, name, sequence: args.sequence },
    });
    return { stopId: stop._id };
  },
});

export const deleteTransportStop = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    stopId: v.id("transportStops"),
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
    const stop = await ctx.db.get(args.stopId);
    if (!stop || stop.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That stop is not available.");
    }
    const assignments = await ctx.db
      .query("transportStudentAssignments")
      .withIndex("by_route", (q) => q.eq("routeId", stop.routeId))
      .collect();
    const inUse = assignments.find(
      (row) => row.stopId === stop._id && row.status === "active",
    );
    if (inUse) {
      throw appError(
        "CONFLICT",
        "Students are assigned to this stop. Move or end those assignments first.",
      );
    }
    await ctx.db.delete(stop._id);
    await auditSchool(ctx, context, {
      action: "transport.stop_deleted",
      resourceType: "transport_stop",
      resourceId: stop._id,
      metadata: { routeId: stop.routeId, name: stop.name },
    });
    return { ok: true };
  },
});

export const createTransportVehicle = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    registrationNumber: v.string(),
    label: v.optional(v.string()),
    vehicleType: v.string(),
    capacity: v.number(),
    insuranceExpiry: v.optional(v.number()),
    fitnessExpiry: v.optional(v.number()),
    permitExpiry: v.optional(v.number()),
    notes: v.optional(v.string()),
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
    const registrationNumber = text(args.registrationNumber, "Registration number", 1, 24);
    const duplicate = await ctx.db
      .query("transportVehicles")
      .withIndex("by_registration", (q) =>
        q.eq("schoolId", school._id).eq("registrationNumber", registrationNumber),
      )
      .unique();
    if (duplicate) {
      appFieldErrors({
        registrationNumber: `Vehicle "${registrationNumber}" is already registered at this school.`,
      });
    }
    const label = optionalText(args.label ?? "", "Label", 80);
    const vehicleType = oneOf(args.vehicleType, VEHICLE_TYPES, "Vehicle type");
    if (!Number.isInteger(args.capacity) || args.capacity < 1 || args.capacity > 1000) {
      appFieldErrors({ capacity: "Capacity must be a whole number between 1 and 1000." });
    }
    const insuranceExpiry =
      args.insuranceExpiry === undefined ? undefined : day(args.insuranceExpiry, "Insurance expiry");
    const fitnessExpiry =
      args.fitnessExpiry === undefined ? undefined : day(args.fitnessExpiry, "Fitness expiry");
    const permitExpiry =
      args.permitExpiry === undefined ? undefined : day(args.permitExpiry, "Permit expiry");
    const notes = optionalText(args.notes ?? "", "Notes", 500);
    const now = Date.now();
    const vehicleId = await ctx.db.insert("transportVehicles", {
      organizationId: school.organizationId,
      schoolId: school._id,
      registrationNumber,
      ...(label ? { label } : {}),
      vehicleType,
      capacity: args.capacity,
      status: "active",
      ...(insuranceExpiry !== undefined ? { insuranceExpiry } : {}),
      ...(fitnessExpiry !== undefined ? { fitnessExpiry } : {}),
      ...(permitExpiry !== undefined ? { permitExpiry } : {}),
      ...(notes ? { notes } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.vehicle_created",
      resourceType: "transport_vehicle",
      resourceId: vehicleId,
      metadata: { registrationNumber, vehicleType, capacity: args.capacity },
    });
    return { vehicleId };
  },
});

export const updateTransportVehicle = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    vehicleId: v.id("transportVehicles"),
    registrationNumber: v.string(),
    label: v.optional(v.string()),
    vehicleType: v.string(),
    capacity: v.number(),
    insuranceExpiry: v.optional(v.number()),
    fitnessExpiry: v.optional(v.number()),
    permitExpiry: v.optional(v.number()),
    notes: v.optional(v.string()),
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
    const vehicle = await requireVehicleInSchool(ctx, school, args.vehicleId);
    const registrationNumber = text(args.registrationNumber, "Registration number", 1, 24);
    const duplicate = await ctx.db
      .query("transportVehicles")
      .withIndex("by_registration", (q) =>
        q.eq("schoolId", school._id).eq("registrationNumber", registrationNumber),
      )
      .unique();
    if (duplicate && duplicate._id !== vehicle._id) {
      appFieldErrors({
        registrationNumber: `Vehicle "${registrationNumber}" is already registered at this school.`,
      });
    }
    const label = optionalText(args.label ?? "", "Label", 80);
    const vehicleType = oneOf(args.vehicleType, VEHICLE_TYPES, "Vehicle type");
    if (!Number.isInteger(args.capacity) || args.capacity < 1 || args.capacity > 1000) {
      appFieldErrors({ capacity: "Capacity must be a whole number between 1 and 1000." });
    }
    const activeAssignment = await ctx.db
      .query("transportRouteVehicles")
      .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
      .collect();
    const assigned = activeAssignment.find((row) => row.status === "active");
    if (assigned && args.capacity < vehicle.capacity) {
      const route = await ctx.db.get(assigned.routeId);
      const riders = await activeStudentAssignmentsOf(ctx, assigned.routeId);
      if (args.capacity < riders.length) {
        appFieldErrors({
          capacity: `${riders.length} students ride this vehicle on ${route?.name ?? "its route"}; capacity cannot drop below that.`,
        });
      }
    }
    const insuranceExpiry =
      args.insuranceExpiry === undefined ? undefined : day(args.insuranceExpiry, "Insurance expiry");
    const fitnessExpiry =
      args.fitnessExpiry === undefined ? undefined : day(args.fitnessExpiry, "Fitness expiry");
    const permitExpiry =
      args.permitExpiry === undefined ? undefined : day(args.permitExpiry, "Permit expiry");
    const notes = optionalText(args.notes ?? "", "Notes", 500);
    await ctx.db.patch(vehicle._id, {
      registrationNumber,
      label: label ?? undefined,
      vehicleType,
      capacity: args.capacity,
      insuranceExpiry,
      fitnessExpiry,
      permitExpiry,
      notes: notes ?? undefined,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "transport.vehicle_updated",
      resourceType: "transport_vehicle",
      resourceId: vehicle._id,
      metadata: { registrationNumber, vehicleType, capacity: args.capacity },
    });
    return { vehicleId: vehicle._id };
  },
});

export const setTransportVehicleStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    vehicleId: v.id("transportVehicles"),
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
    const school = context.school;
    const vehicle = await requireVehicleInSchool(ctx, school, args.vehicleId);
    const status = oneOf(
      args.status,
      ["active", "maintenance", "retired"] as const,
      "Status",
    );
    if (status !== "active") {
      const assignments = await ctx.db
        .query("transportRouteVehicles")
        .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
        .collect();
      const active = assignments.find((row) => row.status === "active");
      if (active) {
        const route = await ctx.db.get(active.routeId);
        throw appError(
          "CONFLICT",
          `This vehicle is assigned to ${route?.name ?? "a route"}. Remove it from the route before changing its status.`,
        );
      }
    }
    await ctx.db.patch(vehicle._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action: "transport.vehicle_status_changed",
      resourceType: "transport_vehicle",
      resourceId: vehicle._id,
      metadata: { from: vehicle.status, to: status },
    });
    return { status };
  },
});

/* -------------------------------------------------------------------------- */
/* Vehicle/personnel and student assignments                                   */
/* -------------------------------------------------------------------------- */

export const assignTransportVehicle = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    vehicleId: v.id("transportVehicles"),
    driverMembershipId: v.optional(v.id("memberships")),
    attendantMembershipId: v.optional(v.id("memberships")),
    validFrom: v.optional(v.number()),
    validTo: v.optional(v.number()),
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
    const route = await requireRouteInSchool(ctx, school, args.routeId);
    if (route.status !== "active") {
      throw appError("CONFLICT", "Vehicles can only be assigned to active routes.");
    }
    const vehicle = await requireVehicleInSchool(ctx, school, args.vehicleId);
    if (vehicle.status !== "active") {
      throw appError(
        "CONFLICT",
        "Only active vehicles can be assigned. Vehicles in maintenance or retired cannot serve routes.",
      );
    }

    const existingForRoute = await activeRouteVehicleOf(ctx, route._id);
    if (existingForRoute) {
      throw appError(
        "CONFLICT",
        "This route already has an active vehicle. Remove it before assigning another.",
      );
    }
    const existingForVehicle = await ctx.db
      .query("transportRouteVehicles")
      .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
      .collect();
    const vehicleTaken = existingForVehicle.find(
      (row) => row.status === "active" && row.routeId !== route._id,
    );
    if (vehicleTaken) {
      const otherRoute = await ctx.db.get(vehicleTaken.routeId);
      throw appError(
        "CONFLICT",
        `This vehicle is already assigned to ${otherRoute?.name ?? "another route"}.`,
      );
    }

    if (
      args.driverMembershipId &&
      args.attendantMembershipId &&
      args.driverMembershipId === args.attendantMembershipId
    ) {
      appFieldErrors({
        attendantMembershipId: "Driver and attendant must be different people.",
      });
    }
    if (args.driverMembershipId) {
      await requireStaffOfSchool(ctx, school, args.driverMembershipId);
    }
    if (args.attendantMembershipId) {
      await requireStaffOfSchool(ctx, school, args.attendantMembershipId);
    }

    const routeVehicleRows = await ctx.db
      .query("transportRouteVehicles")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    for (const row of routeVehicleRows) {
      if (row.status !== "active" || row.routeId === route._id) continue;
      if (
        args.driverMembershipId &&
        row.driverMembershipId === args.driverMembershipId
      ) {
        const other = await ctx.db.get(row.routeId);
        throw appError(
          "CONFLICT",
          `That driver is already assigned to ${other?.name ?? "another route"}.`,
        );
      }
      if (
        args.attendantMembershipId &&
        row.attendantMembershipId === args.attendantMembershipId
      ) {
        const other = await ctx.db.get(row.routeId);
        throw appError(
          "CONFLICT",
          `That attendant is already assigned to ${other?.name ?? "another route"}.`,
        );
      }
    }

    const validFrom =
      args.validFrom === undefined ? undefined : day(args.validFrom, "Valid from");
    const validTo =
      args.validTo === undefined ? undefined : day(args.validTo, "Valid to");
    if (validFrom !== undefined && validTo !== undefined && validFrom > validTo) {
      appFieldErrors({ validTo: "Valid to must be on or after valid from." });
    }
    const now = Date.now();
    const assignmentId = await ctx.db.insert("transportRouteVehicles", {
      organizationId: school.organizationId,
      schoolId: school._id,
      routeId: route._id,
      vehicleId: vehicle._id,
      ...(args.driverMembershipId
        ? { driverMembershipId: args.driverMembershipId }
        : {}),
      ...(args.attendantMembershipId
        ? { attendantMembershipId: args.attendantMembershipId }
        : {}),
      status: "active",
      ...(validFrom !== undefined ? { validFrom } : {}),
      ...(validTo !== undefined ? { validTo } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.vehicle_assigned",
      resourceType: "transport_route_vehicle",
      resourceId: assignmentId,
      metadata: {
        routeId: route._id,
        vehicleId: vehicle._id,
        hasDriver: Boolean(args.driverMembershipId),
        hasAttendant: Boolean(args.attendantMembershipId),
      },
    });
    return { assignmentId };
  },
});

export const removeTransportRouteVehicle = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    assignmentId: v.id("transportRouteVehicles"),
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
    const assignment = await ctx.db.get(args.assignmentId);
    if (!assignment || assignment.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That assignment is not available.");
    }
    if (assignment.status !== "active") {
      throw appError("CONFLICT", "That assignment is no longer active.");
    }
    const now = Date.now();
    await ctx.db.patch(assignment._id, { status: "ended", updatedAt: now });
    await auditSchool(ctx, context, {
      action: "transport.vehicle_removed",
      resourceType: "transport_route_vehicle",
      resourceId: assignment._id,
      metadata: { routeId: assignment.routeId, vehicleId: assignment.vehicleId },
    });
    return { ok: true };
  },
});

export const assignTransportStudent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    routeId: v.id("transportRoutes"),
    stopId: v.id("transportStops"),
    direction: v.string(),
    effectiveFrom: v.optional(v.number()),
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
    const route = await requireRouteInSchool(ctx, school, args.routeId);
    if (route.status !== "active") {
      throw appError("CONFLICT", "Students can only be assigned to active routes.");
    }
    const stop = await ctx.db.get(args.stopId);
    if (!stop || stop.schoolId !== school._id || stop.routeId !== route._id) {
      throw appError("VALIDATION", "Choose a stop that belongs to this route.");
    }
    const student = await ctx.db.get(args.studentId);
    if (!student || student.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That student is not available at this school.");
    }
    if (student.status !== "active") {
      throw appError("CONFLICT", "Only active students can be assigned to transport.");
    }
    const direction = oneOf(args.direction, DIRECTIONS, "Direction");

    const studentAssignments = await ctx.db
      .query("transportStudentAssignments")
      .withIndex("by_student", (q) => q.eq("studentId", student._id))
      .collect();
    const conflict = studentAssignments.find(
      (row) =>
        row.status === "active" &&
        row.schoolId === school._id &&
        directionsOverlap(row.direction, direction),
    );
    if (conflict) {
      const otherRoute = await ctx.db.get(conflict.routeId);
      throw appError(
        "CONFLICT",
        `${student.firstName} ${student.lastName} already has an active ${conflict.direction} assignment on ${otherRoute?.name ?? "another route"}. End it first.`,
      );
    }

    const current = await activeStudentAssignmentsOf(ctx, route._id);
    const { capacity, source } = await routeCapacityOf(ctx, route);
    if (capacity !== null && current.length >= capacity) {
      throw appError(
        "CONFLICT",
        `${route.name} is at its configured capacity (${capacity}${source === "vehicle" ? " seats on the assigned vehicle" : " students"}).`,
      );
    }

    const effectiveFrom =
      args.effectiveFrom === undefined
        ? Date.now()
        : day(args.effectiveFrom, "Effective from");
    const now = Date.now();
    const assignmentId = await ctx.db.insert("transportStudentAssignments", {
      organizationId: school.organizationId,
      schoolId: school._id,
      studentId: student._id,
      routeId: route._id,
      stopId: stop._id,
      direction,
      effectiveFrom,
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.student_assigned",
      resourceType: "transport_student_assignment",
      resourceId: assignmentId,
      metadata: {
        studentId: student._id,
        routeId: route._id,
        stopId: stop._id,
        direction,
      },
    });
    return { assignmentId };
  },
});

export const endTransportStudentAssignment = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    assignmentId: v.id("transportStudentAssignments"),
    reason: v.optional(v.string()),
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
    const assignment = await ctx.db.get(args.assignmentId);
    if (!assignment || assignment.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That assignment is not available.");
    }
    if (assignment.status !== "active") {
      throw appError("CONFLICT", "That assignment is already ended.");
    }
    const reason = optionalText(args.reason ?? "", "Reason", 300);
    const now = Date.now();
    await ctx.db.patch(assignment._id, {
      status: "ended",
      endedAt: now,
      effectiveTo: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.assignment_ended",
      resourceType: "transport_student_assignment",
      resourceId: assignment._id,
      metadata: {
        studentId: assignment.studentId,
        routeId: assignment.routeId,
        ...(reason ? { reason } : {}),
      },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Trip attendance                                                             */
/* -------------------------------------------------------------------------- */

export const saveTripAttendance = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    date: v.string(),
    direction: v.string(),
    marks: v.array(
      v.object({
        assignmentId: v.id("transportStudentAssignments"),
        status: v.string(),
        notes: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const date = dateString(args.date, "Date");
    if (date > new Date().toISOString().slice(0, 10)) {
      throw appError("VALIDATION", "Trip attendance cannot be recorded for a future date.");
    }
    const direction = oneOf(args.direction, TRIP_DIRECTIONS, "Direction");
    const school = context.school;
    const route = await requireRouteInSchool(ctx, school, args.routeId);
    if (route.status !== "active") {
      throw appError(
        "CONFLICT",
        "Attendance can only be recorded for active routes.",
      );
    }
    if (args.marks.length === 0) {
      appFieldErrors({ marks: "Add at least one student before saving." });
    }

    const session = await tripSessionFor(
      ctx,
      school._id,
      route._id,
      date,
      direction,
    );
    if (session?.status === "finalized") {
      throw appError(
        "CONFLICT",
        "This trip is finalized. Reopen it before changing attendance.",
      );
    }

    const eligible = (await activeStudentAssignmentsOf(ctx, route._id)).filter(
      (row) => row.direction === "both" || row.direction === direction,
    );
    const eligibleIds = new Set(eligible.map((row) => String(row._id)));
    const seen = new Set<string>();
    for (const mark of args.marks) {
      oneOf(mark.status, ATTENDANCE_STATUSES, "Status");
      if (!eligibleIds.has(mark.assignmentId)) {
        appFieldErrors({
          marks: "One of the selected students is not assigned to this route for that trip direction.",
        });
      }
      if (seen.has(mark.assignmentId)) {
        appFieldErrors({ marks: "The same student appears more than once." });
      }
      seen.add(mark.assignmentId);
    }

    const existingRows = session
      ? await ctx.db
          .query("transportTripAttendance")
          .withIndex("by_trip", (q) => q.eq("tripId", session._id))
          .collect()
      : [];
    const existingByAssignment = new Map(
      existingRows.map((row) => [row.assignmentId, row]),
    );
    const assignmentById = new Map(eligible.map((row) => [row._id, row]));

    const now = Date.now();
    // The trip session must exist before any attendance row references it.
    let tripId: Id<"transportTrips">;
    if (session) {
      tripId = session._id;
      await ctx.db.patch(session._id, {
        recordedByUserId: context.access.userId,
        updatedAt: now,
      });
    } else {
      tripId = await ctx.db.insert("transportTrips", {
        organizationId: school.organizationId,
        schoolId: school._id,
        routeId: route._id,
        date,
        direction,
        status: "open",
        recordedByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
    }

    const counts: Record<string, number> = {};
    for (const mark of args.marks) {
      const status = oneOf(mark.status, ATTENDANCE_STATUSES, "Status");
      const notes = optionalText(mark.notes ?? "", "Notes", 300);
      const assignment = assignmentById.get(mark.assignmentId);
      if (!assignment) continue;
      const current = existingByAssignment.get(mark.assignmentId);
      if (current) {
        await ctx.db.patch(current._id, {
          status,
          notes: notes || undefined,
          recordedByUserId: context.access.userId,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("transportTripAttendance", {
          organizationId: school.organizationId,
          schoolId: school._id,
          tripId,
          assignmentId: assignment._id,
          studentId: assignment.studentId,
          status,
          ...(notes ? { notes } : {}),
          recordedByUserId: context.access.userId,
          createdAt: now,
          updatedAt: now,
        });
      }
      counts[status] = (counts[status] ?? 0) + 1;
    }

    await auditSchool(ctx, context, {
      action: "transport.trip_recorded",
      resourceType: "transport_trip",
      resourceId: tripId,
      metadata: { routeId: route._id, date, direction, saved: args.marks.length, counts },
    });
    return { tripId, saved: args.marks.length };
  },
});

export const finalizeTrip = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    date: v.string(),
    direction: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const date = dateString(args.date, "Date");
    const direction = oneOf(args.direction, TRIP_DIRECTIONS, "Direction");
    const school = context.school;
    const route = await requireRouteInSchool(ctx, school, args.routeId);
    const session = await tripSessionFor(
      ctx,
      school._id,
      route._id,
      date,
      direction,
    );
    if (!session) {
      throw appError("CONFLICT", "No trip attendance has been recorded for that date.");
    }
    if (session.status === "finalized") {
      throw appError("CONFLICT", "That trip is already finalized.");
    }
    const records = await ctx.db
      .query("transportTripAttendance")
      .withIndex("by_trip", (q) => q.eq("tripId", session._id))
      .collect();
    if (records.length === 0) {
      throw appError("CONFLICT", "Record attendance for the trip before finalizing.");
    }
    const now = Date.now();
    await ctx.db.patch(session._id, {
      status: "finalized",
      finalizedAt: now,
      finalizedByUserId: context.access.userId,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.trip_finalized",
      resourceType: "transport_trip",
      resourceId: session._id,
      metadata: { routeId: route._id, date, direction, records: records.length },
    });
    return { ok: true };
  },
});

export const reopenTrip = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    date: v.string(),
    direction: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const date = dateString(args.date, "Date");
    const direction = oneOf(args.direction, TRIP_DIRECTIONS, "Direction");
    const reason = optionalText(args.reason, "Reason", 300);
    if (!reason || reason.length < 5) {
      appFieldErrors({ reason: "Reopening a trip needs a reason (at least 5 characters)." });
    }
    const school = context.school;
    const route = await requireRouteInSchool(ctx, school, args.routeId);
    const session = await tripSessionFor(
      ctx,
      school._id,
      route._id,
      date,
      direction,
    );
    if (!session) {
      throw appError("NOT_FOUND", "That trip is not available.");
    }
    if (session.status !== "finalized") {
      throw appError("CONFLICT", "That trip is not finalized.");
    }
    const now = Date.now();
    await ctx.db.patch(session._id, {
      status: "open",
      finalizedAt: undefined,
      finalizedByUserId: undefined,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.trip_reopened",
      resourceType: "transport_trip",
      resourceId: session._id,
      metadata: { routeId: route._id, date, direction, reason },
    });
    return { ok: true };
  },
});

export const recordTransportVehicleMaintenance = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    vehicleId: v.id("transportVehicles"),
    description: v.string(),
    servicedAt: v.number(),
    costMinor: v.optional(v.number()),
    vendor: v.optional(v.string()),
    nextDueAt: v.optional(v.number()),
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
    const vehicle = await requireVehicleInSchool(ctx, school, args.vehicleId);
    const description = text(args.description, "Description", 2, 300);
    const servicedAt = day(args.servicedAt, "Service date");
    const nextDueAt =
      args.nextDueAt === undefined ? undefined : day(args.nextDueAt, "Next due date");
    const costMinor = args.costMinor ?? 0;
    if (!Number.isInteger(costMinor) || costMinor < 0 || costMinor > 1_00_00_00) {
      appFieldErrors({ costMinor: "Cost must be a non-negative whole amount." });
    }
    const vendor = optionalText(args.vendor ?? "", "Vendor", 120);
    const now = Date.now();
    const recordId = await ctx.db.insert("transportMaintenance", {
      organizationId: school.organizationId,
      schoolId: school._id,
      vehicleId: vehicle._id,
      description,
      servicedAt,
      ...(costMinor > 0 ? { costMinor } : {}),
      ...(vendor ? { vendor } : {}),
      ...(nextDueAt !== undefined ? { nextDueAt } : {}),
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });
    const vehiclePatch: Record<string, unknown> = { updatedAt: now };
    if (!vehicle.lastServicedAt || servicedAt > vehicle.lastServicedAt) {
      vehiclePatch.lastServicedAt = servicedAt;
    }
    if (nextDueAt !== undefined) vehiclePatch.nextServiceDueAt = nextDueAt;
    await ctx.db.patch(vehicle._id, vehiclePatch);
    await auditSchool(ctx, context, {
      action: "transport.maintenance_recorded",
      resourceType: "transport_maintenance",
      resourceId: recordId,
      metadata: {
        vehicleId: vehicle._id,
        description,
        servicedAt,
        costMinor,
      },
    });
    return { recordId };
  },
});

/* -------------------------------------------------------------------------- */
/* Phase 17 — driver workspace, live location and boarding events              */
/* -------------------------------------------------------------------------- */

const BOARDING_STATUSES = ["boarded", "dropped"] as const;

/** Membership ids the signed-in user holds inside this school context. */
function membershipIdsOf(context: SchoolContext): Set<string> {
  const ids = new Set<string>();
  for (const entry of context.access.matched) {
    ids.add(String(entry.membership._id));
  }
  return ids;
}

/**
 * The vehicle this user drives on a route. A transport manager may act on any
 * route; everybody else must actually be the assigned driver.
 */
async function requireDriverRoute(
  ctx: DbCtx,
  context: SchoolContext,
  routeId: Id<"transportRoutes">,
): Promise<{
  route: Doc<"transportRoutes">;
  routeVehicle: Doc<"transportRouteVehicles">;
  vehicle: Doc<"transportVehicles">;
}> {
  const route = await requireRouteInSchool(ctx, context.school, routeId);
  const rows = await ctx.db
    .query("transportRouteVehicles")
    .withIndex("by_route", (q) => q.eq("routeId", route._id))
    .collect();
  const active = rows.filter((row) => row.status === "active");
  const mine = membershipIdsOf(context);
  const assigned = active.find(
    (row) => row.driverMembershipId && mine.has(String(row.driverMembershipId)),
  );
  if (!assigned) {
    throw appError(
      "FORBIDDEN",
      "You are not the assigned driver for this route.",
    );
  }
  const vehicle = await ctx.db.get(assigned.vehicleId);
  if (!vehicle) {
    throw appError("NOT_FOUND", "The vehicle on this route is not available.");
  }
  return { route, routeVehicle: assigned, vehicle };
}

/**
 * Everything the driver screen needs for today, in one live query: the routes
 * assigned to this driver, the vehicle on each, the ordered stops, the roster
 * with its latest boarding state, the latest reported position and the eSSL
 * terminal attached to the vehicle.
 */
export const driverWorkspace = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    direction: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "portal.driver.read",
    );
    const school = context.school;
    const direction = oneOf(
      args.direction ?? "pickup",
      TRIP_DIRECTIONS,
      "Direction",
    );
    const date = localDate(Date.now(), school.timezone);
    const mine = membershipIdsOf(context);

    const routeVehicles = await ctx.db
      .query("transportRouteVehicles")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const assigned = routeVehicles.filter(
      (row) =>
        row.status === "active" &&
        row.driverMembershipId &&
        mine.has(String(row.driverMembershipId)),
    );

    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const studentById = new Map(students.map((row) => [row._id, row]));
    const nameOf = (studentId: Id<"students">) => {
      const student = studentById.get(studentId);
      return student
        ? `${student.firstName} ${student.lastName}`
        : "Unknown student";
    };

    const routes = [];
    for (const routeVehicle of assigned) {
      const route = await ctx.db.get(routeVehicle.routeId);
      if (!route || route.status !== "active") continue;
      const vehicle = await ctx.db.get(routeVehicle.vehicleId);

      const stops = (
        await ctx.db
          .query("transportStops")
          .withIndex("by_route", (q) => q.eq("routeId", route._id))
          .collect()
      ).sort((a, b) => a.sequence - b.sequence);
      const stopById = new Map(stops.map((stop) => [stop._id, stop]));

      const session = await tripSessionFor(
        ctx,
        school._id,
        route._id,
        date,
        direction,
      );
      const events = session
        ? await ctx.db
            .query("transportBoardings")
            .withIndex("by_trip", (q) => q.eq("tripId", session._id))
            .collect()
        : [];

      const latestByStudent = new Map<string, Doc<"transportBoardings">>();
      for (const event of events) {
        const key = String(event.studentId);
        const current = latestByStudent.get(key);
        if (!current || event.recordedAt >= current.recordedAt) {
          latestByStudent.set(key, event);
        }
      }

      const assignments = (
        await activeStudentAssignmentsOf(ctx, route._id)
      ).filter(
        (row) => row.direction === "both" || row.direction === direction,
      );

      const roster = assignments
        .map((assignment) => {
          const student = studentById.get(assignment.studentId);
          const event = latestByStudent.get(String(assignment.studentId));
          const stop = stopById.get(assignment.stopId);
          return {
            assignmentId: assignment._id,
            studentId: assignment.studentId,
            name: student
              ? `${student.firstName} ${student.lastName}`
              : "Unknown student",
            admissionNumber: student?.admissionNumber ?? "—",
            stopName: stop?.name ?? "Unknown stop",
            stopSequence: stop?.sequence ?? 999,
            status: event?.status ?? null,
            statusAt: event?.recordedAt ?? null,
            source: event?.source ?? null,
          };
        })
        .sort(
          (a, b) =>
            a.stopSequence - b.stopSequence || a.name.localeCompare(b.name),
        );

      const locationRows = vehicle
        ? await ctx.db
            .query("transportVehicleLocations")
            .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
            .order("desc")
            .take(1)
        : [];
      const lastLocation = locationRows[0] ?? null;

      const devices = await ctx.db
        .query("transportEsslDevices")
        .withIndex("by_school", (q) => q.eq("schoolId", school._id))
        .collect();
      const device =
        devices.find(
          (row) =>
            row.status === "active" && row.vehicleId === routeVehicle.vehicleId,
        ) ?? null;

      routes.push({
        routeId: route._id,
        routeName: route.name,
        vehicleId: routeVehicle.vehicleId,
        vehicleLabel: vehicle
          ? (vehicle.label ?? vehicle.registrationNumber)
          : "Unassigned vehicle",
        registrationNumber: vehicle?.registrationNumber ?? null,
        tripStatus: session?.status ?? "none",
        stops: stops.map((stop) => ({
          id: stop._id,
          name: stop.name,
          sequence: stop.sequence,
          latitude: stop.latitude ?? null,
          longitude: stop.longitude ?? null,
          pickupTimeMinutes: stop.pickupTimeMinutes ?? null,
          dropTimeMinutes: stop.dropTimeMinutes ?? null,
          studentCount: assignments.filter((row) => row.stopId === stop._id)
            .length,
        })),
        roster,
        recentEvents: [...events]
          .sort((a, b) => b.recordedAt - a.recordedAt)
          .slice(0, 20)
          .map((event) => ({
            id: event._id,
            studentName: nameOf(event.studentId),
            status: event.status,
            at: event.recordedAt,
            source: event.source,
            latitude: event.latitude ?? null,
            longitude: event.longitude ?? null,
          })),
        lastLocation: lastLocation
          ? {
              latitude: lastLocation.latitude,
              longitude: lastLocation.longitude,
              recordedAt: lastLocation.recordedAt,
              accuracyMeters: lastLocation.accuracyMeters ?? null,
              source: lastLocation.source,
            }
          : null,
        essl: device
          ? {
              serial: device.serial,
              label: device.label,
              lastSeenAt: device.lastSeenAt ?? null,
              lastPunchAt: device.lastPunchAt ?? null,
            }
          : null,
        counts: {
          total: roster.length,
          boarded: roster.filter((row) => row.status === "boarded").length,
          dropped: roster.filter((row) => row.status === "dropped").length,
        },
      });
    }

    return {
      schoolName: school.name,
      date,
      direction,
      routes,
      can: {
        track: context.permissions.has("transport.track"),
        board: context.permissions.has("transport.boarding.record"),
      },
    };
  },
});

/** Starts (or reopens) today's trip so the driver can begin recording. */
export const startDriverTrip = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    direction: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "portal.driver.read",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const direction = oneOf(args.direction, TRIP_DIRECTIONS, "Direction");
    const { route } = await requireDriverRoute(ctx, context, args.routeId);
    if (route.status !== "active") {
      throw appError("CONFLICT", "This route is not active.");
    }
    const date = localDate(Date.now(), school.timezone);
    const now = Date.now();
    const session = await tripSessionFor(
      ctx,
      school._id,
      route._id,
      date,
      direction,
    );

    if (!session) {
      const tripId = await ctx.db.insert("transportTrips", {
        organizationId: school.organizationId,
        schoolId: school._id,
        routeId: route._id,
        date,
        direction,
        status: "open",
        recordedByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
      await auditSchool(ctx, context, {
        action: "transport.driver_trip_started",
        resourceType: "transport_trip",
        resourceId: tripId,
        metadata: { routeId: route._id, date, direction },
      });
      return { tripId, status: "open" as const, date };
    }

    if (session.status === "finalized") {
      await ctx.db.patch(session._id, {
        status: "open",
        finalizedAt: undefined,
        finalizedByUserId: undefined,
        recordedByUserId: context.access.userId,
        updatedAt: now,
      });
    }
    await auditSchool(ctx, context, {
      action: "transport.driver_trip_started",
      resourceType: "transport_trip",
      resourceId: session._id,
      metadata: { routeId: route._id, date, direction },
    });
    return { tripId: session._id, status: "open" as const, date };
  },
});

/** Ends today's trip; attendance cannot be changed afterwards until reopened. */
export const finishDriverTrip = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    direction: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "portal.driver.read",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const direction = oneOf(args.direction, TRIP_DIRECTIONS, "Direction");
    const { route } = await requireDriverRoute(ctx, context, args.routeId);
    const date = localDate(Date.now(), school.timezone);
    const session = await tripSessionFor(
      ctx,
      school._id,
      route._id,
      date,
      direction,
    );
    if (!session) {
      throw appError("CONFLICT", "Start the trip before ending it.");
    }
    const now = Date.now();
    await ctx.db.patch(session._id, {
      status: "finalized",
      finalizedAt: now,
      finalizedByUserId: context.access.userId,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.driver_trip_ended",
      resourceType: "transport_trip",
      resourceId: session._id,
      metadata: { routeId: route._id, date, direction },
    });
    return { tripId: session._id, status: "finalized" as const };
  },
});

/**
 * Publishes one position for the driver's vehicle. Positions closer than three
 * seconds apart are ignored, so a fast geolocation callback cannot flood the
 * table or wake every connected parent on every GPS tick.
 */
export const recordVehicleLocation = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    latitude: v.number(),
    longitude: v.number(),
    accuracyMeters: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.track",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const { vehicle } = await requireDriverRoute(ctx, context, args.routeId);
    if (!Number.isFinite(args.latitude) || args.latitude < -90 || args.latitude > 90) {
      throw appError("VALIDATION", "Latitude must be between -90 and 90.");
    }
    if (
      !Number.isFinite(args.longitude) ||
      args.longitude < -180 ||
      args.longitude > 180
    ) {
      throw appError("VALIDATION", "Longitude must be between -180 and 180.");
    }

    const now = Date.now();
    const previous = await ctx.db
      .query("transportVehicleLocations")
      .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
      .order("desc")
      .take(1);
    if (previous[0] && now - previous[0].recordedAt < 3000) {
      return { recorded: false as const, recordedAt: previous[0].recordedAt };
    }

    await ctx.db.insert("transportVehicleLocations", {
      organizationId: school.organizationId,
      schoolId: school._id,
      vehicleId: vehicle._id,
      latitude: args.latitude,
      longitude: args.longitude,
      ...(args.accuracyMeters !== undefined
        ? { accuracyMeters: Math.max(0, Math.round(args.accuracyMeters)) }
        : {}),
      source: "driver",
      recordedByUserId: context.access.userId,
      recordedAt: now,
      createdAt: now,
    });
    return { recorded: true as const, recordedAt: now };
  },
});

/**
 * Records a student boarding or leaving the vehicle. The student must be
 * actively assigned to this route for this direction. Repeating the latest
 * state is a no-op, so a double tap or a retried request cannot create noise.
 */
export const recordStudentBoarding = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    routeId: v.id("transportRoutes"),
    direction: v.string(),
    assignmentId: v.id("transportStudentAssignments"),
    status: v.string(),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "transport.boarding.record",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const direction = oneOf(args.direction, TRIP_DIRECTIONS, "Direction");
    const status = oneOf(args.status, BOARDING_STATUSES, "Status");
    const { route, vehicle } = await requireDriverRoute(
      ctx,
      context,
      args.routeId,
    );

    const assignment = await ctx.db.get(args.assignmentId);
    if (!assignment || assignment.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That student assignment is not available.");
    }
    if (assignment.routeId !== route._id || assignment.status !== "active") {
      throw appError(
        "CONFLICT",
        "That student is not actively assigned to this route.",
      );
    }
    if (assignment.direction !== "both" && assignment.direction !== direction) {
      throw appError(
        "CONFLICT",
        "That student is not assigned to this direction on this route.",
      );
    }

    const date = localDate(Date.now(), school.timezone);
    const now = Date.now();
    let session = await tripSessionFor(
      ctx,
      school._id,
      route._id,
      date,
      direction,
    );
    if (session?.status === "finalized") {
      throw appError(
        "CONFLICT",
        "This trip is finished. Start it again before recording boarding.",
      );
    }
    if (!session) {
      const tripId = await ctx.db.insert("transportTrips", {
        organizationId: school.organizationId,
        schoolId: school._id,
        routeId: route._id,
        date,
        direction,
        status: "open",
        recordedByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
      session = await ctx.db.get(tripId);
    }
    if (!session) {
      throw appError("CONFLICT", "The trip could not be opened.");
    }

    const existing = await ctx.db
      .query("transportBoardings")
      .withIndex("by_trip", (q) => q.eq("tripId", session._id))
      .collect();
    const latest = existing
      .filter((row) => row.assignmentId === assignment._id)
      .sort((a, b) => b.recordedAt - a.recordedAt)[0];
    if (latest?.status === status) {
      return { boardingId: latest._id, status, deduped: true as const };
    }

    // Fall back to the last reported vehicle position, so an event recorded
    // without a fresh GPS fix still says where the student got on or off.
    let latitude = args.latitude;
    let longitude = args.longitude;
    if (latitude === undefined || longitude === undefined) {
      const last = await ctx.db
        .query("transportVehicleLocations")
        .withIndex("by_vehicle", (q) => q.eq("vehicleId", vehicle._id))
        .order("desc")
        .take(1);
      latitude = latitude ?? last[0]?.latitude;
      longitude = longitude ?? last[0]?.longitude;
    }
    const boardingId = await ctx.db.insert("transportBoardings", {
      organizationId: school.organizationId,
      schoolId: school._id,
      tripId: session._id,
      routeId: route._id,
      assignmentId: assignment._id,
      studentId: assignment.studentId,
      stopId: assignment.stopId,
      status,
      ...(latitude !== undefined ? { latitude } : {}),
      ...(longitude !== undefined ? { longitude } : {}),
      source: "driver",
      recordedByUserId: context.access.userId,
      recordedAt: now,
      createdAt: now,
    });
    await ctx.db.patch(session._id, {
      recordedByUserId: context.access.userId,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "transport.boarding_recorded",
      resourceType: "transport_trip",
      resourceId: session._id,
      metadata: {
        routeId: route._id,
        studentId: assignment.studentId,
        status,
        date,
        direction,
        source: "driver",
      },
    });
    return { boardingId, status, deduped: false as const };
  },
});
