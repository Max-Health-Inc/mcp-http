/** `submit_feedback` for MCP servers: the report schema, the tool, a D1 store and a summary for the team. */

export {
  FEEDBACK_KINDS,
  FEEDBACK_LIMITS,
  FEEDBACK_POLICY,
  FEEDBACK_SEVERITIES,
  FEEDBACK_STATUSES,
  FeedbackKind,
  FeedbackReport,
  FeedbackSeverity,
} from "./schema.js";
export type {
  ClientInfo,
  FeedbackDesk,
  FeedbackOutcome,
  FeedbackReceipt,
  FeedbackRecord,
  FeedbackStatus,
  NewFeedback,
} from "./schema.js";
export { FEEDBACK_TABLE_SQL, SqlFeedbackDesk } from "./store.js";
export type { FeedbackDb, FeedbackNotifier, FeedbackStatement } from "./store.js";
export {
  SUBMIT_FEEDBACK_TOOL,
  feedbackInstruction,
  feedbackSummary,
  registerFeedbackTool,
} from "./tool.js";
export type { FeedbackCaller, FeedbackToolOptions } from "./tool.js";
