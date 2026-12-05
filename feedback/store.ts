import { z } from "zod";
import {
  FEEDBACK_KINDS,
  FEEDBACK_POLICY,
  FEEDBACK_STATUSES,
  FeedbackKind,
  FeedbackSeverity,
  FeedbackStatus,
  type FeedbackDesk,
  type FeedbackEntry,
  type FeedbackFilter,
  type FeedbackListing,
  type FeedbackOutcome,
  type FeedbackRecord,
  type NewFeedback,
} from "./schema.js";

/** The part of a D1 database the store uses, so `@cloudflare/workers-types` stays out of the dependency tree. */
export interface FeedbackStatement {
  bind(...values: unknown[]): FeedbackStatement;
  first(): Promise<unknown>;
  run(): Promise<unknown>;
  all(): Promise<unknown>;
}

export interface FeedbackDb {
  prepare(sql: string): FeedbackStatement;
}

/** Tells the team about stored feedback; it may fail, the report stays. */
export type FeedbackNotifier = (record: FeedbackRecord) => Promise<void>;

const INSERT = `INSERT INTO feedback (created_at, updated_at, account_id, member_id, kind, severity, request, attempted, missing, subject,
  client_name, client_version, server_version, locale) VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) RETURNING id`;

const CountRow = z.object({ n: z.number() });
const IdRow = z.object({ id: z.number() });
const ChangesRow = z.object({ meta: z.object({ changes: z.number() }) });
const TallyRow = z.object({ kind: FeedbackKind, status: FeedbackStatus, n: z.number() });
const Rows = <T extends z.ZodType>(row: T) => z.object({ results: z.array(row) });

const COLUMNS =
  "id, created_at, updated_at, account_id, member_id, kind, severity, request, attempted, missing, subject, client_name, client_version, server_version, locale, status";

const EntryRow = z
  .object({
    id: z.number(),
    created_at: z.number(),
    updated_at: z.number(),
    account_id: z.string(),
    member_id: z.string().nullable(),
    kind: FeedbackKind,
    severity: FeedbackSeverity.nullable(),
    request: z.string(),
    attempted: z.string(),
    missing: z.string(),
    subject: z.string().nullable(),
    client_name: z.string().nullable(),
    client_version: z.string().nullable(),
    server_version: z.string(),
    locale: z.string().nullable(),
    status: FeedbackStatus,
  })
  .transform((row): FeedbackEntry => ({
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    accountId: row.account_id,
    memberId: row.member_id,
    kind: row.kind,
    severity: row.severity,
    request: row.request,
    attempted: row.attempted,
    missing: row.missing,
    subject: row.subject,
    client: row.client_name
      ? { name: row.client_name, version: row.client_version ?? "" }
      : null,
    serverVersion: row.server_version,
    locale: row.locale,
    status: row.status,
  }));

const MATCH = "(?1 IS NULL OR kind = ?1) AND (?2 IS NULL OR status = ?2)";

function zeroes<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
}

/** Feedback kept in the D1 (SQLite) table `db/feedback.sql` creates, at most {@link FEEDBACK_POLICY.perAccount} per account and window, then handed to the notifier. */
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

  /** Reports matching the filter, newest first, with the counts filter chips show. */
  async list(filter: FeedbackFilter): Promise<FeedbackListing> {
    const kind = filter.kind ?? null;
    const status = filter.status ?? null;
    const [found, tally] = await Promise.all([
      this.db
        .prepare(
          `SELECT ${COLUMNS} FROM feedback WHERE ${MATCH} ORDER BY id DESC LIMIT ?3 OFFSET ?4`,
        )
        .bind(kind, status, filter.limit, filter.offset)
        .all(),
      this.db
        .prepare("SELECT kind, status, COUNT(*) AS n FROM feedback GROUP BY kind, status")
        .all(),
    ]);
    const counts = { status: zeroes(FEEDBACK_STATUSES), kind: zeroes(FEEDBACK_KINDS) };
    let total = 0;
    for (const row of Rows(TallyRow).parse(tally).results) {
      if (kind === null || row.kind === kind) counts.status[row.status] += row.n;
      if (status === null || row.status === status) counts.kind[row.kind] += row.n;
      if (
        (kind === null || row.kind === kind) &&
        (status === null || row.status === status)
      )
        total += row.n;
    }
    return { entries: Rows(EntryRow).parse(found).results, total, counts };
  }

  /** One report, or null when there is none with this number. */
  async get(id: number): Promise<FeedbackEntry | null> {
    const row = await this.db
      .prepare(`SELECT ${COLUMNS} FROM feedback WHERE id = ?`)
      .bind(id)
      .first();
    return row === null ? null : EntryRow.parse(row);
  }

  /** Moves a report to another status; false when there is none with this number or it already has that status. */
  async setStatus(id: number, status: FeedbackStatus): Promise<boolean> {
    const result = await this.db
      .prepare(
        "UPDATE feedback SET status = ?1, updated_at = ?2 WHERE id = ?3 AND status <> ?1",
      )
      .bind(status, this.clock(), id)
      .run();
    const changes = ChangesRow.safeParse(result);
    return changes.success ? changes.data.meta.changes > 0 : false;
  }
}
