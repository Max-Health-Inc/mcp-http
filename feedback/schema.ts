import { z } from "zod";

export const FEEDBACK_KINDS = [
  "missing_capability",
  "bug",
  "wrong_result",
  "idea",
] as const;
export const FeedbackKind = z.enum(FEEDBACK_KINDS);
export type FeedbackKind = z.infer<typeof FeedbackKind>;

export const FEEDBACK_SEVERITIES = ["blocking", "workaround", "nice_to_have"] as const;
export const FeedbackSeverity = z.enum(FEEDBACK_SEVERITIES);
export type FeedbackSeverity = z.infer<typeof FeedbackSeverity>;

export const FEEDBACK_STATUSES = ["open", "planned", "done", "wontfix"] as const;
export const FeedbackStatus = z.enum(FEEDBACK_STATUSES);
export type FeedbackStatus = z.infer<typeof FeedbackStatus>;

const HOUR_MS = 3600 * 1000;

/** How much feedback one account can send. */
export const FEEDBACK_POLICY = { perAccount: 10, windowMs: HOUR_MS } as const;

/** Upper bounds of the free-text fields, in characters. */
export const FEEDBACK_LIMITS = {
  request: 2000,
  attempted: 4000,
  missing: 1000,
  subject: 200,
} as const;

const text = (max: number) => z.string().trim().min(1).max(max);

/** What the model reports for the user. */
export const FeedbackReport = z.object({
  kind: FeedbackKind.describe(
    "missing_capability: no tool does it; bug: a tool fails; wrong_result: a tool answers but the result is wrong; idea: a suggestion.",
  ),
  request: text(FEEDBACK_LIMITS.request).describe(
    "What the user wanted, in their words or a faithful summary.",
  ),
  attempted: z
    .string()
    .trim()
    .max(FEEDBACK_LIMITS.attempted)
    .optional()
    .describe("Tools tried, with the errors they returned."),
  missing: text(FEEDBACK_LIMITS.missing).describe("What would be needed to do it."),
  severity: FeedbackSeverity.optional().describe(
    "blocking: the user cannot go on; workaround: there is a way around it; nice_to_have.",
  ),
});
export type FeedbackReport = z.infer<typeof FeedbackReport>;

export interface ClientInfo {
  name: string;
  version: string;
}

/** A report with who sent it and from where, ready to store. */
export interface NewFeedback extends FeedbackReport {
  accountId: string;
  memberId: string | null;
  /** What the feedback is about, in the product's own terms (a jurisdiction, a game). */
  subject: string | null;
  client: ClientInfo | null;
  serverVersion: string;
  locale: string | null;
}

/** A stored report, as the team is told about it. */
export interface FeedbackRecord extends Omit<NewFeedback, "attempted" | "severity"> {
  id: number;
  createdAt: number;
  attempted: string;
  severity: FeedbackSeverity | null;
}

/** A stored report as the team triages it. */
export interface FeedbackEntry extends FeedbackRecord {
  status: FeedbackStatus;
  updatedAt: number;
}

/** Which reports to list; an absent kind or status lists every one. */
export interface FeedbackFilter {
  kind?: FeedbackKind | null;
  status?: FeedbackStatus | null;
  limit: number;
  offset: number;
}

export interface FeedbackListing {
  entries: FeedbackEntry[];
  /** Reports matching the whole filter. */
  total: number;
  /** For filter chips: each status under the kind filter, and each kind under the status filter. */
  counts: { status: Record<FeedbackStatus, number>; kind: Record<FeedbackKind, number> };
}

export interface FeedbackReceipt {
  id: number;
  status: FeedbackStatus;
}

export type FeedbackOutcome =
  ({ kind: "stored" } & FeedbackReceipt) | { kind: "rate_limited" };

/** Where feedback goes. */
export interface FeedbackDesk {
  submit(entry: NewFeedback): Promise<FeedbackOutcome>;
}
