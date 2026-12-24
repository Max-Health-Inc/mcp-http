import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";

const CLOCK_SKEW_SECONDS = 30;

const keySets = new Map<string, JWTVerifyGetKey>();

/** One remote key set per JWKS URI, so its fetched keys and cooldown are shared by every verification. */
export function remoteKeySet(jwksUri: string): JWTVerifyGetKey {
  const cached = keySets.get(jwksUri);
  if (cached) return cached;
  const keys = createRemoteJWKSet(new URL(jwksUri));
  keySets.set(jwksUri, keys);
  return keys;
}

export interface AccessTokenExpectations {
  jwksUri: string;
  issuers: readonly string[];
  audience?: string;
  /** Claims the token must carry besides `exp`, e.g. `["sub"]`. */
  requiredClaims?: readonly string[];
}

/** The claims of a JWT whose signature verifies against `jwksUri` and whose `iss`, `exp` and `aud` hold; throws jose's error otherwise. */
export async function verifyAccessToken(
  token: string,
  expected: AccessTokenExpectations,
): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, remoteKeySet(expected.jwksUri), {
    issuer: [...expected.issuers],
    requiredClaims: ["exp", ...(expected.requiredClaims ?? [])],
    clockTolerance: CLOCK_SKEW_SECONDS,
    ...(expected.audience !== undefined ? { audience: expected.audience } : {}),
  });
  return payload;
}
