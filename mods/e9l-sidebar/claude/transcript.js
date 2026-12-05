// A Claude helper's session in a pane of its own: what it was asked, what it answered and
// each tool it called with all it sent and got back, read from its transcript
// (`agent-<id>.jsonl`). The sidebar opens it below the Claude terminal when a helper's row
// is clicked, running or ended, and closes it on a second click. A running helper's new
// lines show as it writes them.
import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { theme, props, readTextFile, checking } from "herdr";
// Not readTextFile for the transcript: it answers null past 1 MiB, and transcripts pass that.
import * as fs from "fs/promises";
import { claudeSubagentState } from "./subagents.js";
import { TEXT, Icon } from "../views/ui.js";

const TRANSCRIPT_POLL_MS = 1500;
const TRANSCRIPT_MAX_ENTRIES = 600; // the oldest go first: a long run stays quick to draw
const TRANSCRIPT_TEXT_MAX = 4000; // characters of one prompt, answer, call or result

const short = (s, max = TRANSCRIPT_TEXT_MAX) => {
  const text = String(s ?? "").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const firstLine = (s) =>
  String(s ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean) ?? "";

// What a tool call is about, in one line: its description, command, file or search.
export function toolSummary(input) {
  const i = input ?? {};
  const pick = i.description ?? i.command ?? i.file_path ?? i.notebook_path ?? i.path ?? i.pattern ?? i.url ?? i.query ?? i.prompt;
  if (pick != null) return firstLine(pick);
  const any = Object.values(i).find((v) => typeof v === "string");
  return any ? firstLine(any) : "";
}

// A tool call's whole input, always open: a command or a file's content as it is, every
// other field as "key: value". A one-line field the summary already shows is left out.
export function toolDetail(input) {
  const head = toolSummary(input);
  const lines = [];
  for (const [key, value] of Object.entries(input ?? {})) {
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    if (!text || (!text.includes("\n") && text.trim() === head)) continue;
    lines.push(key === "command" || key === "content" ? text : `${key}: ${text}`);
  }
  return short(lines.join("\n"));
}

// A tool result's text: a string, or the text parts of a list.
const resultText = (content) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter((p) => p?.type === "text")
          .map((p) => p.text)
          .join("\n")
      : "";

// The lines of a transcript worth reading, in order: `prompt` (what the helper was told),
// `text` (what it answered), `tool` (a call: its tool, what about, and its whole input in
// `detail`) and `result` (what came back, `error` when it failed). Thinking, attachments
// and the API traffic Claude Code also logs there are left out.
export function transcriptEntries(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type !== "user" && entry?.type !== "assistant") continue;
    const at = Date.parse(entry.timestamp);
    const when = Number.isNaN(at) ? null : at;
    const said = entry.type === "user" ? "prompt" : "text";
    const content = entry.message?.content;
    if (typeof content === "string") {
      if (content.trim()) out.push({ kind: said, text: short(content), at: when });
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part?.type === "text" && part.text?.trim()) out.push({ kind: said, text: short(part.text), at: when });
      else if (part?.type === "tool_use")
        out.push({ kind: "tool", tool: part.name, text: toolSummary(part.input), detail: toolDetail(part.input), at: when });
      else if (part?.type === "tool_result")
        out.push({ kind: "result", text: short(resultText(part.content)), error: part.is_error === true, at: when });
    }
  }
  return out;
}

export class Transcript {
  // props: { title, runs: [{ title, transcript, meta }] }: one run, or each run of a repeated helper.
  init(_given, cx) {
    const p = props() ?? {};
    this.title = p.title ?? "Sub-agent";
    this.runs = (Array.isArray(p.runs) ? p.runs : []).map((r) => ({
      ...r,
      read: 0, // characters of the transcript already turned into entries
      entries: [],
      state: "running",
      final: false,
    }));
    this.scroll = ScrollHandle.new();
    this.count = 0;
    if (checking()) return;
    const poll = (cx) =>
      cx.spawn(async (cx) => {
        if (await this.poll()) cx.notify();
      });
    poll(cx);
    cx.timer.every(TRANSCRIPT_POLL_MS, poll);
  }

  // Reads what each unfinished run wrote since the last look. True when something new came.
  async poll() {
    if (this.busy) return false;
    this.busy = true;
    let grew = false;
    try {
      for (const run of this.runs) {
        if (run.final) continue;
        const meta = run.meta ? await readTextFile(run.meta) : null;
        let state = run.state;
        try {
          state = claudeSubagentState(meta ? JSON.parse(meta) : null);
        } catch {
          // A meta file caught mid-write: the state stays as it was.
        }
        let text = null;
        try {
          text = await fs.readFile(run.transcript, "utf8");
        } catch {
          text = null; // not written yet
        }
        // A transcript only grows; read up to its last whole line, the rest comes next time.
        const end = text ? text.lastIndexOf("\n") + 1 : 0;
        if (end > run.read) {
          run.entries.push(...transcriptEntries(text.slice(run.read, end)));
          run.read = end;
          grew = true;
        }
        if (state !== run.state) grew = true;
        run.state = state;
        // Ended and read after it ended: nothing more will come.
        run.final = state !== "running";
      }
    } finally {
      this.busy = false;
    }
    return grew;
  }

  // At the end of the list: new entries then keep it there, as a terminal would.
  atEnd() {
    const y = this.scroll.offset().y;
    return y + this.scroll.viewport_size().height >= this.scroll.content_size().height - 1;
  }

  render(cx) {
    const t = theme();
    // Commands and results in the code face the app uses.
    this.mono = cx?.theme?.()?.typography?.mono ?? null;
    const many = this.runs.length > 1;
    const rows = this.runs.flatMap((run, i) => [
      ...(many ? [this.runHeading(run, i, t)] : []),
      ...run.entries.map((e, j) => this.entry(e, `${i}-${j}`, t)),
    ]);
    const shown = rows.slice(-TRANSCRIPT_MAX_ENTRIES);
    if (shown.length !== this.count) {
      if (this.count === 0 || this.atEnd()) this.scroll.scroll_to_item(shown.length - 1);
      this.count = shown.length;
    }
    const state = this.runs.at(-1)?.state ?? "running";
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.background)
      .text_color(t.foreground)
      .text_size(TEXT.small)
      .child(this.heading(state, t))
      .child(
        v_flex()
          .id("transcript")
          .flex_1()
          .min_h(0)
          .px(12)
          .py(8)
          .gap(6)
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .children(shown.length ? shown : [div().text_color(t.dim).child(this.runs.length ? "Nothing written yet" : "No transcript")]),
      );
  }

  heading(state, t) {
    const mark =
      state === "running"
        ? div().size(8).mx(3).flex_none().rounded_full().bg(t.working)
        : Icon(state === "done" ? "check" : "x", 12).text_color(state === "done" ? t.done : t.dim);
    return h_flex()
      .flex_none()
      .h(32)
      .px(12)
      .gap(8)
      .items_center()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .child(Icon("bot", 14).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().font_bold().text_size(TEXT.body).child(this.title))
      .child(div().text_color(t.muted).child(state))
      .child(mark);
  }

  runHeading(run, i, t) {
    return div()
      .id(`run-${i}`)
      .mt(i ? 10 : 0)
      .pb(2)
      .border_b(1)
      .border_color(t.border)
      .text_color(t.muted)
      .font_bold()
      .child(`${run.title ?? `Run ${i + 1}`} · ${run.state}`);
  }

  // Code as it was written: the code face, its lines kept, long ones wrapped.
  code(text, color, t) {
    return div()
      .min_w(0)
      .px(8)
      .py(6)
      .rounded(6)
      .bg(t.surface)
      .text_color(color)
      .text_size(TEXT.label)
      .whitespace_normal()
      .when(Boolean(this.mono), (el) => el.font_family(this.mono))
      .child(text);
  }

  // Every call shows open: its tool and what about, its whole input, then its whole result.
  entry(e, key, t) {
    if (e.kind === "tool")
      return v_flex()
        .id(`e-${key}`)
        .mt(4)
        .gap(3)
        .min_w(0)
        .child(
          h_flex()
            .gap(6)
            .min_w(0)
            .child(div().flex_none().text_color(t.ansi4).font_bold().child(e.tool))
            .child(div().min_w(0).whitespace_normal().text_color(t.muted).child(e.text)),
        )
        .when(Boolean(e.detail), (el) => el.child(this.code(e.detail, t.foreground, t)));
    if (e.kind === "result")
      return div()
        .id(`e-${key}`)
        .ml(12)
        .pl(6)
        .border_l(2)
        .border_color(e.error ? t.blocked : t.border)
        .child(this.code(e.text || "(empty)", e.error ? t.blocked : t.muted, t));
    // A prompt or an answer: whole paragraphs, the prompt set off as the helper's task.
    return div()
      .id(`e-${key}`)
      .when(e.kind === "prompt", (el) => el.p(8).rounded(6).bg(t.surface).text_color(t.muted))
      .when(e.kind === "text", (el) => el.text_color(t.foreground))
      .whitespace_normal()
      .child(e.text);
  }
}
