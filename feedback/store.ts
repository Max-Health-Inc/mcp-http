import { z } from "zod";
import {
  FEEDBACK_POLICY,
  type FeedbackDesk,
  type FeedbackOutcome,
  type FeedbackRecord,
  type NewFeedback,
} from "./schema.js";

/** The part of a D1 database the store uses, so `@cloudflare/workers-types` stays out of the dependency tree. */
export interface FeedbackStatement {
  bind(...values: unknown[]): FeedbackStatement;
  first(): Promise<unknown>;
  run(): Promise<unknown>;
}

export interface FeedbackDb {
  prepare(sql: string): FeedbackStatement;
}

/** Tells the team about stored feedback; it may fail, the report stays. */
export type FeedbackNotifier = (record: FeedbackRecord) => Promise<void>;

/** The table the store writes, for a product's migrations. */
export const FEEDBACK_TABLE_SQL = `CREATE TABLE IF NOT EXISTS feedback (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  account_id      TEXT NOT NULL,
  member_id       TEXT,
  kind            TEXT NOT NULL CHECK (kind IN ('missing_capability', 'bug', 'wrong_result', 'idea')),
  severity        TEXT CHECK (severity IN ('blocking', 'workaround', 'nice_to_have')),
  request         TEXT NOT NULL,
  attempted       TEXT NOT NULL DEFAULT '',
  missing         TEXT NOT NULL,
  subject         TEXT,
  client_name     TEXT,
  client_version  TEXT,
  server_version  TEXT NOT NULL,
  locale          TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'planned', 'done', 'wontfix'))
);
CREATE INDEX IF NOT EXISTS idx_feedback_account ON feedback (account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback (status, created_at);
`;

const INSERT = `INSERT INTO feedback (created_at, updated_at, account_id, member_id, kind, severity, request, attempted, missing, subject,
  client_name, client_version, server_version, locale) VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) RETURNING id`;

const CountRow = z.object({ n: z.number() });
const IdRow = z.object({ id: z.number() });

/** Feedback kept in a D1 (SQLite) table, at most {@link FEEDBACK_POLICY.perAccount} per account and window, then handed to the notifier. */
export class SqlFeedbackDesk implements FeedbackDesk {
  constructor(
    private readonly db: FeedbackDb,
    private readonly notify?: FeedbackNotifier,
    private readonly clock: () => number = Date.now,
  ) {}

  async submit(entry: NewFeedback): Promise<FeedbackOutcome> {
    const now = this.clock();
    const recent = await this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM feedback WHERE account_id = ? AND created_at > ?",
      )
      .bind(entry.accountId, now - FEEDBACK_POLICY.windowMs)
      .first();
    if (CountRow.parse(recent).n >= FEEDBACK_POLICY.perAccount)
      return { kind: "rate_limited" };
    const { id } = IdRow.parse(
      await this.db
        .prepare(INSERT)
        .bind(
          now,
          entry.accountId,
          entry.memberId,
          entry.kind,
          entry.severity ?? null,
          entry.request,
          entry.attempted ?? "",
          entry.missing,
          entry.subject,
          entry.client?.name ?? null,
          entry.client?.version ?? null,
          entry.serverVersion,
          entry.locale,
        )
        .first(),
    );
    if (this.notify) {
      const record: FeedbackRecord = {
        ...entry,
        id,
        createdAt: now,
        attempted: entry.attempted ?? "",
        severity: entry.severity ?? null,
      };
      await this.notify(record).catch(() => undefined);
    }
    return { kind: "stored", id, status: "open" };
  }
}
