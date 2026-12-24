/** Access-token verification without the MCP transport: safe to import where `@modelcontextprotocol/server` is not installed. */

export { extractBearer } from "../src/jwt.js";
export { remoteKeySet, verifyAccessToken } from "../src/verify.js";
export type { AccessTokenExpectations } from "../src/verify.js";
