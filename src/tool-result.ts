import type { CallToolResult } from "@modelcontextprotocol/server";

export interface ToolTextOptions {
  /** The call failed: hosts show the text as the tool's error. The text is kept as written, with no prefix. */
  isError?: boolean;
}

/** A tool result holding one text block. */
export function toolText(text: string, options: ToolTextOptions = {}): CallToolResult {
  return {
    content: [{ type: "text", text }],
    ...(options.isError === true ? { isError: true } : {}),
  };
}
