import { describe, it, expect } from "bun:test";
import { remoteKeySet } from "../src/index.js";

describe("remoteKeySet", () => {
  it("hands out one key set per JWKS URI", () => {
    const uri = "https://idp.example.com/realms/main/protocol/openid-connect/certs";
    expect(remoteKeySet(uri)).toBe(remoteKeySet(uri));
  });

  it("keeps the key sets of different URIs apart", () => {
    expect(remoteKeySet("https://a.example.com/jwks")).not.toBe(
      remoteKeySet("https://b.example.com/jwks"),
    );
  });
});
