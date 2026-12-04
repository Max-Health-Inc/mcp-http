import {
  CLIENT_INFO_META_KEY,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  FEEDBACK_LIMITS,
  FeedbackReport,
  type ClientInfo,
  type FeedbackDesk,
  type FeedbackRecord,
} from "./schema.js";

export interface FeedbackCaller {
  accountId: string;
  memberId?: string | null;
}

export interface FeedbackToolOptions {
  /** The product name the user knows, e.g. "Legal Tools". */
  product: string;
  desk: FeedbackDesk;
  /** The signed-in account, or a function that finds it at call time; without one the tool asks the user to sign in. */
  caller: FeedbackCaller | (() => FeedbackCaller | undefined);
  serverVersion: string;
  /** Describes the optional `subject` input in the product's terms; without it the tool takes no subject. */
  subject?: string;
  locale?: string | null;
}

export const SUBMIT_FEEDBACK_TOOL = "submit_feedback";

/** The sentence for the server instructions: when to offer feedback and when to send it. */
export function feedbackInstruction(product: string): string {
  return (
    `When the user wants something ${product}'s tools cannot do, or a tool keeps failing or answers wrongly, say so honestly and offer the closest workaround, ` +
    `then ask whether to send it to the ${product} team as feedback. Call ${SUBMIT_FEEDBACK_TOOL} only after they agree, summarized in neutral words ` +
    "without personal details beyond what the request needs. Never send feedback for something the tools can do."
  );
}

const ClientEnvelope = z.object({ name: z.string(), version: z.string() });

/** The calling client as a 2026-07-28 request names it in its envelope; a per-request server has no other source. */
function clientOf(ctx: ServerContext): ClientInfo | null {
  const envelope: unknown = ctx.mcpReq.envelope;
  const info = ClientEnvelope.safeParse(
    typeof envelope === "object" && envelope !== null
      ? Reflect.get(envelope, CLIENT_INFO_META_KEY)
      : undefined,
  );
  return info.success
    ? { name: info.data.name.slice(0, 200), version: info.data.version.slice(0, 100) }
    : null;
}

/** Registers `submit_feedback`, which stores what the user could not do and tells the team. */
export function registerFeedbackTool(
  server: McpServer,
  options: FeedbackToolOptions,
): void {
  const { product, desk, caller, serverVersion } = options;
  const inputSchema = FeedbackReport.extend({
    subject: z
      .string()
      .trim()
      .min(1)
      .max(FEEDBACK_LIMITS.subject)
      .optional()
      .describe(options.subject ?? "What the feedback is about."),
  });
  server.registerTool(
    SUBMIT_FEEDBACK_TOOL,
    {
      title: "Send feedback",
      description:
        `Tell the ${product} team what the user wanted and the tools could not do: a missing capability, a tool that fails or gives a wrong result, or an idea. ` +
        "Only after the user agreed to send it, and never for something the tools can do. Write it in neutral words without personal details beyond what the request needs.",
      inputSchema,
      annotations: {
        title: "Send feedback",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (input, ctx) => {
      const who = typeof caller === "function" ? caller() : caller;
      if (!who) {
        return {
          isError: true,
          content: [{ type: "text", text: `Sign in to ${product} to send feedback.` }],
        };
      }
      const outcome = await desk.submit({
        kind: input.kind,
        request: input.request,
        attempted: input.attempted,
        missing: input.missing,
        severity: input.severity,
        accountId: who.accountId,
        memberId: who.memberId ?? null,
        subject: options.subject ? (input.subject ?? null) : null,
        client: clientOf(ctx),
        serverVersion,
        locale: options.locale ?? null,
      });
      if (outcome.kind === "rate_limited") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "This account has sent a lot of feedback in the last hour. Please try again later.",
            },
          ],
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `Thanks, the ${product} team got your feedback #${String(outcome.id)}.`,
          },
        ],
        structuredContent: { id: outcome.id, status: outcome.status },
      };
    },
  );
}

/** A plain-text summary of one report for the team, in English. */
export function feedbackSummary(
  record: FeedbackRecord,
  product: string,
): { subject: string; text: string } {
  const severity = record.severity ? ` (${record.severity})` : "";
  const client = record.client
    ? `${record.client.name} ${record.client.version}`.trim()
    : "";
  const lines: Array<[string, string | null]> = [
    ["Request", record.request],
    ["Tried", record.attempted],
    ["Missing", record.missing],
    ["About", record.subject],
    [
      "Account",
      record.memberId
        ? `${record.accountId} (member ${record.memberId})`
        : record.accountId,
    ],
    ["Client", client],
    ["Server", [record.serverVersion, record.locale].filter(Boolean).join(" · ")],
  ];
  return {
    subject: `${product} feedback #${String(record.id)}: ${record.kind}${severity}`,
    text: lines
      .flatMap(([label, value]) => (value ? [`${label}: ${value}`] : []))
      .join("\n"),
  };
}
