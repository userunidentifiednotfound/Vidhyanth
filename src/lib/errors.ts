export function errorCodeOf(error: unknown): string | null {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { code?: unknown } }).data;
    if (data && typeof data.code === "string") return data.code;
  }
  return null;
}

export function errorMessageOf(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { message?: unknown } }).data;
    if (data && typeof data.message === "string" && data.message.length < 300) {
      return data.message;
    }
  }
  return fallback;
}

export function fieldErrorsOf(error: unknown): Record<string, string> {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { fields?: unknown } }).data;
    if (data && data.fields && typeof data.fields === "object") {
      return data.fields as Record<string, string>;
    }
  }
  return {};
}

export function safeReturnTo(value: string | null, fallback = "/app"): string {
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  return value;
}
