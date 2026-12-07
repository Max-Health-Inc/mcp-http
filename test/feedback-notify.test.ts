import { describe, it, expect } from "bun:test";
import {
  feedbackSummary,
  mailFeedbackNotifier,
  type FeedbackMail,
  type FeedbackRecord,
  type FeedbackSendResult,
} from "../feedback/index.js";

const RECORD: FeedbackRecord = {
  id: 7,
  createdAt: 0,
  accountId: "acct-1",
  memberId: null,
  kind: "bug",
  severity: "blocking",
  request: "Export the plan",
  attempted: "export",
  missing: "the export failed",
  subject: null,
  client: null,
  serverVersion: "1.0.0",
  locale: "en",
};

function recorder(result: FeedbackSendResult) {
  const sent: FeedbackMail[] = [];
  const warnings: Array<[string, Record<string, unknown>]> = [];
  return {
    sent,
    warnings,
    mailer: {
      send: (mail: FeedbackMail) => {
        sent.push(mail);
        return Promise.resolve(result);
      },
    },
    log: {
      warn: (message: string, fields: Record<string, unknown>) =>
        warnings.push([message, fields]),
    },
  };
}

describe("mailFeedbackNotifier", () => {
  it("mails the report's summary from the sender to the team", async () => {
    const r = recorder({ success: true });
    await mailFeedbackNotifier({
      product: "Tools",
      from: "noreply@x.test",
      to: "team@x.test",
      mailer: r.mailer,
      log: r.log,
    })(RECORD);
    expect(r.sent).toEqual([
      { from: "noreply@x.test", to: "team@x.test", ...feedbackSummary(RECORD, "Tools") },
    ]);
    expect(r.warnings).toEqual([]);
  });

  it("logs the report id and the reason when the send fails, without throwing", async () => {
    const r = recorder({ success: false, error: "rejected" });
    await mailFeedbackNotifier({
      product: "Tools",
      from: "a@x.test",
      to: "b@x.test",
      mailer: r.mailer,
      log: r.log,
    })(RECORD);
    expect(r.warnings).toEqual([
      ["feedback stored without an email to the team", { id: 7, error: "rejected" }],
    ]);
  });

  it("only logs when no outgoing mail is configured", async () => {
    const r = recorder({ success: true });
    await mailFeedbackNotifier({
      product: "Tools",
      from: "a@x.test",
      to: "b@x.test",
      mailer: null,
      log: r.log,
    })(RECORD);
    expect(r.sent).toEqual([]);
    expect(r.warnings.map(([, fields]) => fields)).toEqual([{ id: 7 }]);
  });
});
