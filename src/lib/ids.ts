/**
 * Convex document ids are opaque, lowercase base32 strings. Route parameters
 * are user-editable, so validate the shape before querying: sending a malformed
 * id to the backend produces a validator error rather than a "not found".
 */
export function looksLikeConvexId(value: string | undefined | null): boolean {
  if (!value) return false;
  return /^[a-z0-9]{20,64}$/i.test(value);
}
