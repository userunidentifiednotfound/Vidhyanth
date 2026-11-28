/**
 * Vidhyanth — shared resource-type vocabulary.
 *
 * The schema stores `resourceType` as `v.array(v.string())` (backwards
 * compatible with any existing rows). This module is the single source of truth
 * for the types the application recognises, and every new create/update validates
 * against it server-side with `oneOf`. The client uses it to render chips and
 * offer a controlled picker.
 */

export const RESOURCE_TYPES = [
  "classroom",
  "laboratory",
  "computer_laboratory",
  "library",
  "auditorium",
  "sports_facility",
  "auditorium",
  "other",
] as const;

export type ResourceType = (typeof RESOURCE_TYPES)[number];

export const RESOURCE_TYPE_LABELS: Record<string, string> = {
  classroom: "Classroom",
  laboratory: "Laboratory",
  computer_laboratory: "Computer laboratory",
  library: "Library",
  auditorium: "Auditorium",
  sports_facility: "Sports facility",
  other: "Other / school-defined",
};

/** Labels used in tables and detail views. */ export const resourceTypeLabel = (
  types: string[] | null | undefined,
): string => {
  if (!types || types.length === 0) return "—";
  return types.map((t) => RESOURCE_TYPE_LABELS[t] ?? t).join(", ");
};

/** Build a readable capacity line for a room or resource. */ export const resourceCapacityLine = (
  capacity: number | null | undefined,
  typeLabel: string,
): string => {
  if (capacity == null) return typeLabel;
  return `${typeLabel}${capacity ? ` · ${capacity}` : ""}`;
};
