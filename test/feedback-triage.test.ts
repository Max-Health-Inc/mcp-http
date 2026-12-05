import { describe, it, expect } from "bun:test";
import { SqlFeedbackDesk, type NewFeedback } from "../feedback/index.js";
import { sqliteDb } from "./helpers/feedback-db.js";

function report(overrides: Partial<NewFeedback> = {}): NewFeedback {
  return {
    kind: "bug",
    request: "Resign the game",
    missing: "a resign that works",
    accountId: "acct-1",
    memberId: null,
    subject: null,
    client: null,
    serverVersion: "1.0.0",
    locale: null,
    ...overrides,
  };
}

async function deskWith(kinds: Array<NewFeedback["kind"]>) {
  let now = 1_000;
  const { db } = sqliteDb();
  const desk = new SqlFeedbackDesk(db, undefined, () => (now += 10));
  for (const [n, kind] of kinds.entries())
    await desk.submit(report({ kind, accountId: `acct-${String(n)}` }));
  return desk;
}

describe("reading feedback for triage", () => {
  it("lists the newest first, a page at a time, with the total that matches", async () => {
    const desk = await deskWith([
      "bug",
      "idea",
      "bug",
      "wrong_result",
      "missing_capability",
    ]);
    const first = await desk.list({ limit: 2, offset: 0 });
    expect(first.entries.map((e) => e.id)).toEqual([5, 4]);
    expect(first.total).toBe(5);
    expect((await desk.list({ limit: 2, offset: 4 })).entries.map((e) => e.id)).toEqual([
      1,
    ]);
  });

  it("filters by kind and status, and counts each value for the chips without its own filter", async () => {
    const desk = await deskWith(["bug", "idea", "bug", "idea"]);
    await desk.setStatus(1, "done");

    const bugs = await desk.list({ kind: "bug", limit: 10, offset: 0 });
    expect(bugs.entries.map((e) => e.id)).toEqual([3, 1]);
    expect(bugs.counts.status).toEqual({ open: 1, planned: 0, done: 1, wontfix: 0 });
    expect(bugs.counts.kind).toEqual({
      missing_capability: 0,
      bug: 2,
      wrong_result: 0,
      idea: 2,
    });

    const openBugs = await desk.list({
      kind: "bug",
      status: "open",
      limit: 10,
      offset: 0,
    });
    expect(openBugs.entries.map((e) => e.id)).toEqual([3]);
    expect(openBugs.total).toBe(1);
    expect(openBugs.counts.kind).toEqual({
      missing_capability: 0,
      bug: 1,
      wrong_result: 0,
      idea: 2,
    });
  });

  it("reads one report with everything it was stored with, and nothing for an unknown number", async () => {
    const desk = await deskWith([]);
    await desk.submit(
      report({
        attempted: "resign button",
        severity: "blocking",
        subject: "game 42",
        memberId: "m-1",
        client: { name: "claude-ai", version: "1.2" },
        locale: "de",
      }),
    );
    expect(await desk.get(1)).toMatchObject({
      id: 1,
      kind: "bug",
      severity: "blocking",
      attempted: "resign button",
      subject: "game 42",
      memberId: "m-1",
      client: { name: "claude-ai", version: "1.2" },
      locale: "de",
      status: "open",
    });
    expect(await desk.get(99)).toBeNull();
  });

  it("moves a report to another status and says when nothing changed", async () => {
    const desk = await deskWith(["idea"]);
    const before = await desk.get(1);
    expect(await desk.setStatus(1, "planned")).toBe(true);
    const after = await desk.get(1);
    expect(after?.status).toBe("planned");
    expect(after?.updatedAt).toBeGreaterThan(before?.updatedAt ?? Infinity);
    expect(await desk.setStatus(1, "planned")).toBe(false);
    expect(await desk.setStatus(99, "done")).toBe(false);
  });
});
