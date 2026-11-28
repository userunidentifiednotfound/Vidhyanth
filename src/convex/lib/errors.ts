import { ConvexError } from "convex/values";

/**
 * Errors that cross the Convex function boundary must be `ConvexError`s: any
 * other thrown error is reported to the browser as a generic server error, so a
 * plain `Error` would drop both our code and our safe message.
 *
 * `data` carries only a stable code and a user-safe message — never stack
 * traces, database details or secrets.
 */
export function appError(code: string, message: string): never {
  throw new ConvexError({ code, message });
}

/**
 * Validation failures that belong to specific form fields. The message is the
 * first field error so callers that only read `message` still get something
 * useful; `fields` lets the UI place each error beside its input.
 */
export function appFieldErrors(fields: Record<string, string>): never {
  const first =
    Object.values(fields)[0] ?? "Please review the highlighted fields.";
  throw new ConvexError({ code: "VALIDATION", message: first, fields });
}

export class AppError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}
