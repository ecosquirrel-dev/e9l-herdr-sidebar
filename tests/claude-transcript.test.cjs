const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Only the pure parts of the transcript pane: what it reads out of a transcript.
function load() {
  const context = { JSON, Date, Object, Array, String };
  vm.createContext(context);
  const source = fs
    .readFileSync(path.join(__dirname, "../mods/e9l-sidebar/claude/transcript.js"), "utf8")
    .replace(/^import\s+[\s\S]*?;\n/gm, "")
    .replace(/^export class [\s\S]*$/m, "")
    .replaceAll("export ", "");
  vm.runInContext(`${source}\nglobalThis.transcriptEntries = transcriptEntries; globalThis.toolSummary = toolSummary; globalThis.toolDetail = toolDetail;`, context);
  return context;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const line = (value) => JSON.stringify({ timestamp: "2026-12-05T10:00:00Z", ...value });

test("a transcript reads as prompt, answers, tool calls and their whole results", () => {
  const { transcriptEntries } = load();
  const text = [
    line({ type: "user", message: { role: "user", content: "Write the tests" } }),
    line({ type: "api-request", params: { messages: [] } }),
    line({ type: "attachment", attachment: {} }),
    line({ type: "assistant", message: { content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "On it." }] } }),
    line({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "src/a.js" } }] } }),
    line({ type: "user", message: { content: [{ type: "tool_result", content: "\n  1 const a\n2 b" }] } }),
    line({ type: "user", message: { content: [{ type: "tool_result", is_error: true, content: [{ type: "text", text: "boom" }] }] } }),
    "{ not json",
    "",
  ].join("\n");
  assert.deepEqual(
    plain(transcriptEntries(text).map((e) => `${e.kind}:${e.tool ?? ""}:${e.text}${e.error ? "!" : ""}`)),
    ["prompt::Write the tests", "text::On it.", "tool:Read:src/a.js", "result::1 const a\n2 b", "result::boom!"],
  );
});

test("a tool call's whole input shows open, without repeating its one-line summary", () => {
  const { toolDetail } = load();
  assert.equal(toolDetail({ description: "Run tests", command: "npm test" }), "npm test");
  assert.equal(toolDetail({ command: "git status" }), "");
  assert.equal(toolDetail({ command: "cd a\nnpm test" }), "cd a\nnpm test");
  assert.equal(toolDetail({ file_path: "a.js", old_string: "x", new_string: "y" }), "old_string: x\nnew_string: y");
  assert.equal(toolDetail({ pattern: "TODO", head_limit: 5 }), "head_limit: 5");
});

test("a tool call is summed up by its description first, then its command or file", () => {
  const { toolSummary } = load();
  assert.equal(toolSummary({ description: "Run tests", command: "npm test" }), "Run tests");
  assert.equal(toolSummary({ command: "git status\ngit diff" }), "git status");
  assert.equal(toolSummary({ pattern: "TODO" }), "TODO");
  assert.equal(toolSummary({ other: "x" }), "x");
  assert.equal(toolSummary(undefined), "");
});
