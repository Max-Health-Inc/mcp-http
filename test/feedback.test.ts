import { describe, it, expect } from "bun:test";
import { McpServer } from "@modelcontextprotocol/server";
import { handleMcpPost } from "../src/transport.js";
import {
  FEEDBACK_POLICY,
  SqlFeedbackDesk,
  feedbackInstruction,
  feedbackSummary,
  registerFeedbackTool,
  type FeedbackRecord,
  type NewFeedback,
} from "../feedback/index.js";
import { MODERN_META } from "./helpers/server.js";
import { sqliteDb } from "./helpers/feedback-db.js";

const REPORT = {
  kind: "missing_capability",
  request: "Compare a provision across two dates",
  attempted: "provision with as_of twice",
  missing: "a diff between two versions",
  severity: "workaround",
};

async function rpc(server: McpServer, method: string, params: Record<string, unknown>) {
  const res = await handleMcpPost({
    createServer: () => server,
    req: new Request("https://api.example.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": method,
        ...(method === "tools/call" ? { "Mcp-Name": "submit_feedback" } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: { ...params, _meta: MODERN_META },
      }),
    }),
  });
  return ((await res.json()) as { result: unknown }).result;
}

async function call(server: McpServer, args: Record<string, unknown>) {
  return (await rpc(server, "tools/call", {
    name: "submit_feedback",
    arguments: args,
  })) as {
    content: Array<{ text: string }>;
    isError?: boolean;
    structuredContent?: { id: number; status: string };
  };
}

function serverWith(desk: SqlFeedbackDesk, accountId = "acct-1"): McpServer {
  const server = new McpServer({ name: "legal-mcp", version: "1.2.3" });
  registerFeedbackTool(server, {
    product: "Legal Tools",
    desk,
    caller: { accountId, memberId: "member-9" },
    serverVersion: "1.2.3",
    subject: "The jurisdiction and citation the feedback is about.",
  });
  return server;
}

describe("submit_feedback", () => {
  it("asks a caller who is not signed in to sign in, and stores nothing", async () => {
    const { db, sqlite } = sqliteDb();
    const desk = new SqlFeedbackDesk(db);
    const session: { account?: string } = {};
    const server = () => {
      const built = new McpServer({ name: "chess", version: "1.0.0" });
      registerFeedbackTool(built, {
        product: "Chess",
        desk,
        caller: () => (session.account ? { accountId: session.account } : undefined),
        serverVersion: "1.0.0",
      });
      return built;
    };

    const refused = await call(server(), REPORT);
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toContain("Sign in");
    expect(sqlite.query("SELECT COUNT(*) AS n FROM feedback").get()).toEqual({ n: 0 });

    session.account = "acct-7";
    expect((await call(server(), REPORT)).isError).toBeFalsy();
    expect(sqlite.query("SELECT account_id FROM feedback").get()).toEqual({
      account_id: "acct-7",
    });
  });

  it("stores the report with who sent it and answers with its number", async () => {
    const { db, sqlite } = sqliteDb();
    const result = await call(serverWith(new SqlFeedbackDesk(db)), {
      ...REPORT,
      subject: "at · § 1295 ABGB",
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ id: 1, status: "open" });
    expect(result.content[0]?.text).toContain("#1");
    const row = sqlite.query("SELECT * FROM feedback WHERE id = 1").get() as Record<
      string,
      unknown
    >;
    expect(row).toMatchObject({
      account_id: "acct-1",
      member_id: "member-9",
      kind: "missing_capability",
      severity: "workaround",
      request: REPORT.request,
      attempted: REPORT.attempted,
      missing: REPORT.missing,
      subject: "at · § 1295 ABGB",
      server_version: "1.2.3",
      status: "open",
    });
  });

  it("refuses a report without what was wanted and what is missing", async () => {
    const { db, sqlite } = sqliteDb();
    const result = await call(serverWith(new SqlFeedbackDesk(db)), {
      kind: "idea",
      request: "  ",
    });

    expect(result.isError).toBe(true);
    expect(sqlite.query("SELECT COUNT(*) AS n FROM feedback").get()).toEqual({ n: 0 });
  });

  it(`takes at most ${FEEDBACK_POLICY.perAccount} reports per account and hour, then says to try later`, async () => {
    let now = 1_000_000;
    const { db } = sqliteDb();
    const desk = new SqlFeedbackDesk(db, undefined, () => now);
    for (let n = 0; n < FEEDBACK_POLICY.perAccount; n++)
      expect((await call(serverWith(desk), REPORT)).isError).toBeFalsy();

    const refused = await call(serverWith(desk), REPORT);
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toContain("try again later");
    expect((await call(serverWith(desk, "acct-2"), REPORT)).isError).toBeFalsy();

    now += FEEDBACK_POLICY.windowMs + 1;
    expect((await call(serverWith(desk), REPORT)).isError).toBeFalsy();
  });

  it("keeps to the hourly limit when an account's reports arrive at once", async () => {
    const { db, sqlite } = sqliteDb();
    const desk = new SqlFeedbackDesk(db, undefined, () => 1_000_000);
    const entry: NewFeedback = {
      kind: "idea",
      request: REPORT.request,
      attempted: REPORT.attempted,
      missing: REPORT.missing,
      accountId: "acct-1",
      memberId: null,
      subject: null,
      client: null,
      serverVersion: "1.0.0",
      locale: null,
    };
    const outcomes = await Promise.all(
      Array.from({ length: FEEDBACK_POLICY.perAccount + 3 }, () => desk.submit(entry)),
    );

    expect(outcomes.filter((outcome) => outcome.kind === "stored")).toHaveLength(
      FEEDBACK_POLICY.perAccount,
    );
    expect(sqlite.query("SELECT COUNT(*) AS n FROM feedback").get()).toEqual({
      n: FEEDBACK_POLICY.perAccount,
    });
  });

  it("tells the team about every stored report, and keeps it when telling fails", async () => {
    const { db, sqlite } = sqliteDb();
    const told: FeedbackRecord[] = [];
    const desk = new SqlFeedbackDesk(db, (record) => {
      told.push(record);
      return Promise.reject(new Error("mail down"));
    });

    const result = await call(serverWith(desk), REPORT);
    expect(result.isError).toBeFalsy();
    expect(told.map((r) => [r.id, r.accountId, r.kind])).toEqual([
      [1, "acct-1", "missing_capability"],
    ]);
    expect(sqlite.query("SELECT COUNT(*) AS n FROM feedback").get()).toEqual({ n: 1 });
  });

  it("is marked as a write that changes nothing outside the product", async () => {
    const listed = (await rpc(
      serverWith(new SqlFeedbackDesk(sqliteDb().db)),
      "tools/list",
      {},
    )) as {
      tools: Array<{ name: string; annotations?: Record<string, unknown> }>;
    };
    expect(
      listed.tools.find((t) => t.name === "submit_feedback")?.annotations,
    ).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });
});

describe("feedback text", () => {
  const record: FeedbackRecord = {
    id: 7,
    createdAt: 0,
    accountId: "acct-1",
    memberId: null,
    kind: "bug",
    severity: "blocking",
    request: "Resign",
    attempted: "",
    missing: "a working resign",
    subject: "game 42",
    client: { name: "claude-ai", version: "1.0" },
    serverVersion: "2.0.0",
    locale: null,
  };

  it("names the product in the instruction the model gets", () => {
    expect(feedbackInstruction("Chess")).toContain("Chess");
    expect(feedbackInstruction("Chess")).toContain("submit_feedback");
  });

  it("gives the team every field that was filled in, and no line for one that was not", () => {
    const summary = feedbackSummary(record, "Chess");
    expect(summary.subject).toContain("#7");
    expect(summary.subject).toContain("bug");
    for (const value of [
      "Resign",
      "a working resign",
      "game 42",
      "acct-1",
      "claude-ai 1.0",
      "2.0.0",
    ])
      expect(summary.text).toContain(value);
    expect(summary.text.split("\n")).toHaveLength(6);
  });
});
