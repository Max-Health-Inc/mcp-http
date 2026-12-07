import type { FeedbackRecord } from "./schema.js";
import type { FeedbackNotifier } from "./store.js";
import { feedbackSummary } from "./tool.js";

export interface FeedbackMail {
  from: string;
  to: string;
  subject: string;
  text: string;
}

export type FeedbackSendResult = { success: true } | { success: false; error: string };

/** Any mailer with this `send`, e.g. `@max-health-inc/utils/mailer` or a Worker `send_email` adapter. */
export interface FeedbackMailer {
  send(mail: FeedbackMail): Promise<FeedbackSendResult>;
}

export interface FeedbackLog {
  warn(message: string, fields: Record<string, unknown>): void;
}

export interface FeedbackMailOptions {
  product: string;
  from: string;
  to: string;
  /** Null when the deployment has no outgoing mail: the report stays stored and is only logged. */
  mailer: FeedbackMailer | null;
  log?: FeedbackLog;
}

/** Mails each stored report's {@link feedbackSummary} to the team; a missing or failing mailer is logged, never thrown. */
export function mailFeedbackNotifier(options: FeedbackMailOptions): FeedbackNotifier {
  return async (record: FeedbackRecord) => {
    const { mailer, log } = options;
    if (!mailer) {
      log?.warn(
        "feedback stored without an email to the team: no outgoing mail configured",
        { id: record.id },
      );
      return;
    }
    const sent = await mailer.send({
      from: options.from,
      to: options.to,
      ...feedbackSummary(record, options.product),
    });
    if (!sent.success)
      log?.warn("feedback stored without an email to the team", {
        id: record.id,
        error: sent.error,
      });
  };
}
