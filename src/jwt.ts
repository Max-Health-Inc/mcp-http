/** Decoding only, no signature verification: the upstream API stays the authoritative validator. */

const CLOCK_SKEW_SECONDS = 30;

/** The Bearer token of an `Authorization` header, or `null` when absent, another scheme, empty, or holding whitespace (RFC 6750 §2.1). */
export function extractBearer(
  authorizationHeader: string | null | undefined,
): string | null {
  if (!authorizationHeader) return null;
  const trimmed = authorizationHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bearer ")) return null;
  const token = trimmed.slice("bearer ".length).trim();
  return token.length > 0 && !/\s/.test(token) ? token : null;
}

/** Unverified payload decode; unexported so an unverified claim never reaches an authorization decision. */
function decodeJwtPayload(token: string): object | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const payloadSegment = parts[1];
  if (!payloadSegment) return null;

  // atob yields latin1; decode the bytes as strict UTF-8 instead.
  const base64 = payloadSegment.replace(/-/g, "+").replace(/_/g, "/");
  let jsonStr: string;
  try {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    jsonStr = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(jsonStr);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** False only when a decodable JWT's `aud` does not contain `resource`; opaque or malformed tokens return true. */
export function jwtNamesAudience(token: string, resource: string): boolean {
  const payload = decodeJwtPayload(token.trim());
  if (payload === null) return true;
  const aud: unknown = "aud" in payload ? payload.aud : undefined;
  if (typeof aud === "string") return aud === resource;
  return Array.isArray(aud) && aud.includes(resource);
}

/** True only when a numeric `exp` is past the skew buffer; opaque, malformed or exp-less tokens return false. */
export function isJwtExpired(token: string): boolean {
  const payload = decodeJwtPayload(token.trim());
  if (payload === null) return false;
  if (!("exp" in payload)) return false;

  const exp = payload.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp)) return false;

  const nowSeconds = Math.floor(Date.now() / 1000);
  return exp < nowSeconds - CLOCK_SKEW_SECONDS;
}
