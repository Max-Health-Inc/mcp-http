import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from "jose";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { remoteKeySet, verifyAccessToken } from "../verify/index.js";

const ISSUER = "https://idp.example.org";
const JWKS_URI = `${ISSUER}/jwks`;

let signingKey: CryptoKey;
let publicJwk: JWK;
const originalFetch = globalThis.fetch;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  signingKey = pair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: "v1", alg: "ES256" };
  globalThis.fetch = ((input: string | URL | Request) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return Promise.resolve(
      url === JWKS_URI
        ? Response.json({ keys: [publicJwk] })
        : new Response(null, { status: 404 }),
    );
  }) as typeof globalThis.fetch;
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

function sign(claims: Record<string, unknown>): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "ES256", kid: "v1" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(signingKey);
}

describe("@maxhealth.tech/mcp-http/verify", () => {
  it("returns the claims of a token the issuer signed", async () => {
    const claims = await verifyAccessToken(
      await sign({ iss: ISSUER, sub: "u1", aud: "api" }),
      {
        jwksUri: JWKS_URI,
        issuers: [ISSUER],
        audience: "api",
      },
    );
    expect(claims.sub).toBe("u1");
  });

  it("throws for another issuer or audience", async () => {
    const token = await sign({
      iss: "https://elsewhere.example.org",
      sub: "u1",
      aud: "api",
    });
    expect(
      verifyAccessToken(token, { jwksUri: JWKS_URI, issuers: [ISSUER] }),
    ).rejects.toThrow();
    const wrongAudience = await sign({ iss: ISSUER, sub: "u1", aud: "other" });
    expect(
      verifyAccessToken(wrongAudience, {
        jwksUri: JWKS_URI,
        issuers: [ISSUER],
        audience: "api",
      }),
    ).rejects.toThrow();
  });

  it("shares one key set per JWKS URI with the root entry", async () => {
    const root = await import("../src/index.js");
    expect(root.remoteKeySet(JWKS_URI)).toBe(remoteKeySet(JWKS_URI));
  });
});

describe("extractBearer on the verify entry", () => {
  it("reads a bearer without loading the MCP server", async () => {
    const { extractBearer } = await import("../verify/index.js");
    expect(extractBearer("bearer abc.def")).toBe("abc.def");
    expect(extractBearer("Basic abc")).toBeNull();
  });
});

function runtimeImports(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return new Set();
  seen.add(file);
  const found = new Set<string>();
  const scanned = new Bun.Transpiler({ loader: "ts" }).scanImports(
    readFileSync(file, "utf8"),
  );
  for (const { path } of scanned) {
    if (!path.startsWith(".")) {
      found.add(path);
      continue;
    }
    const next = resolve(dirname(file), path.replace(/\.js$/, ".ts"));
    for (const nested of runtimeImports(next, seen)) found.add(nested);
  }
  return found;
}

describe("verify entry dependencies", () => {
  it("loads no module of the MCP SDK at runtime", () => {
    const packages = [...runtimeImports(resolve(import.meta.dir, "../verify/index.ts"))];
    expect(packages).toEqual(["jose"]);
  });
});
