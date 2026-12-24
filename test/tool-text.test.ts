import { describe, it, expect } from "bun:test";
import { toolText } from "../src/index.js";

describe("toolText", () => {
  it("wraps text as a single text block", () => {
    expect(toolText("pong")).toEqual({ content: [{ type: "text", text: "pong" }] });
  });

  it("flags a failure without rewriting its message", () => {
    expect(toolText("No such study.", { isError: true })).toEqual({
      content: [{ type: "text", text: "No such study." }],
      isError: true,
    });
  });

  it("leaves isError out when the call succeeded", () => {
    expect("isError" in toolText("ok", { isError: false })).toBe(false);
  });
});
