// The hover card over a Claude Worker row: its steps grouped by sub-agent type with the
// minutes each type took, and beneath them a timeline with one lane per type, so rounds
// (fix, test, fix, test) show as a pattern. Times come from the steps' transcripts, and
// only from the first and last line's "timestamp": no prompt or answer is ever used.
import { div } from "gpui-kit";
import { v_flex, h_flex, HoverCard } from "gpui-base";
// Not herdr's readTextFile: it stops at 1 MiB and answers null past it, and a Worker's
// transcript passes that within the hour (Claude Code logs whole API requests in it).
import * as fs from "fs/promises";

const WORKER_CARD_WIDTH = 260;
const WORKER_LANE_WIDTH = WORKER_CARD_WIDTH - 28; // card padding on both sides
const WORKER_STEP_TTL_MS = 5000; // a running step's times are read again after this
// One color per sub-agent type, in the order the types first ran: the dot in the list
// and the bars in the timeline share it.
const LANE_COLORS = ["ansi4", "ansi2", "ansi3", "ansi5", "ansi6", "ansi12", "ansi10", "ansi13"];

// The `timestamp` of a transcript line, in ms, or null for a line without one.
function lineTime(line) {
  try {
    const at = Date.parse(JSON.parse(line)?.timestamp);
    return Number.isNaN(at) ? null : at;
  } catch {
    return null;
  }
}

// When a transcript starts and when it last wrote, from its first and last lines that
// carry a timestamp; null when none does.
export function transcriptSpan(text) {
  const lines = String(text ?? "").split("\n").filter((l) => l.trim());
  let start = null;
  for (let i = 0; i < lines.length && start === null; i++) start = lineTime(lines[i]);
  if (start === null) return null;
  let end = null;
  for (let i = lines.length - 1; i >= 0 && end === null; i--) end = lineTime(lines[i]);
  return { start, end: end ?? start };
}

// What a transcript's agent does right now, from its last tool call: the call's tool, its
// short description (the line the agent wrote for it, "Watch the review run"), when it
// began, and whether its result is in yet. Only these fields are read: never a command,
// a prompt, an answer or a result. Null before any tool call.
export function transcriptActivity(text) {
  const lines = String(text ?? "").split("\n");
  const answered = new Set();
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].trim()) continue;
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) if (block?.type === "tool_result") answered.add(block.tool_use_id);
    for (let j = content.length - 1; j >= 0; j--) {
      const call = content[j];
      if (call?.type !== "tool_use") continue;
      const label = typeof call.input?.description === "string" ? call.input.description.trim() : "";
      const at = Date.parse(entry.timestamp);
      return { tool: call.name ?? "Tool", label: label || null, at: Number.isNaN(at) ? null : at, pending: !answered.has(call.id) };
    }
  }
  return null;
}

// The step card's line for what a running helper does: the tool call still waiting for its
// result, or, once the result is in, that it is thinking about it.
export function workerNow(activity, now) {
  if (!activity) return null;
  const what = activity.pending ? (activity.label ?? activity.tool) : "Thinking";
  const since = activity.pending && activity.at ? ` · ${workerDuration(now - activity.at)}` : "";
  return `${what}${since}`;
}

// A helper's tool calls in order: each its tool, when it was made, and a text of its
// description and command (for an Agent call, its sub-agent type). The step card keeps
// only the times.
export function transcriptCalls(text) {
  const calls = [];
  for (const line of String(text ?? "").split("\n")) {
    // Most lines are API traffic or results: only a line with a call is parsed.
    if (!line.includes('"tool_use"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    const at = Date.parse(entry.timestamp);
    for (const call of content) {
      if (call?.type !== "tool_use") continue;
      const input = call.input ?? {};
      const what = call.name === "Agent" ? `${input.subagent_type ?? ""} ${input.description ?? ""}` : String(input.command ?? "");
      calls.push({ tool: call.name, text: `${input.description ?? ""}\n${what}`, at: Number.isNaN(at) ? null : at });
    }
  }
  return calls;
}

// "<1 min", "6 min", "1 h 12 min".
export function workerDuration(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "<1 min";
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

// "11:20": a time of day, for the ends of a timeline.
export const clockTime = (ms) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

// A step's span as drawn: a running step reaches up to now.
const drawnSpan = (step, span, now) => span && { start: span.start, end: step.state === "running" ? now : span.end };

// The Worker's steps by type, in the order each type first ran: each lane with its
// steps, their spans, the minutes they took together and the most telling state.
export function workerLanes(steps, spanOf, now) {
  const lanes = new Map();
  for (const step of steps) {
    const type = step.type || "other";
    if (!lanes.has(type)) lanes.set(type, { type, steps: [], spans: [], total: 0 });
    const lane = lanes.get(type);
    const span = drawnSpan(step, spanOf(step), now);
    lane.steps.push(step);
    if (span) {
      lane.spans.push(span);
      lane.total += span.end - span.start;
    }
  }
  const first = (lane) => Math.min(...lane.spans.map((s) => s.start), Infinity);
  return [...lanes.values()]
    .sort((x, y) => first(x) - first(y))
    .map((lane, i) => ({
      ...lane,
      color: LANE_COLORS[i % LANE_COLORS.length],
      state: lane.steps.some((s) => s.state === "running")
        ? "running"
        : lane.steps.at(-1).state === "stopped"
          ? "stopped"
          : "done",
    }));
}

export class WorkerCards {
  constructor(read = (file) => fs.readFile(file, "utf8")) {
    this.read = read;
    this.spans = new Map(); // helper id -> { at, span, final }
  }

  // Called when the pointer reaches a Worker row: reads the times of the Worker and its
  // steps that aren't known yet. An ended step's times never change, so they stay.
  want(helpers, cx, now = Date.now()) {
    const stale = helpers.filter((h) => {
      const kept = this.spans.get(h.id);
      return h.transcript && !(kept && (kept.final || now - kept.at < WORKER_STEP_TTL_MS));
    });
    if (!stale.length || this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        for (const h of stale) {
          let span = null;
          try {
            span = transcriptSpan(await this.read(h.transcript));
          } catch {
            span = null;
          }
          this.spans.set(h.id, { at: now, span, final: h.state !== "running" && span !== null });
        }
      } finally {
        this.loading = false;
      }
      cx.notify();
    });
  }

  spanOf(helper) {
    return this.spans.get(helper.id)?.span ?? null;
  }

  // The Worker's row wrapped in its card. `steps` are the helpers it started. The card's
  // own element is only as wide as its content unless told otherwise, which would pull the
  // row's spinner in from the right edge: card and row both take the full width.
  wrap(row, worker, steps, t, now = Date.now()) {
    return HoverCard.new(`worker-card-${worker.id}`)
      .w_full()
      .anchor("left_center")
      .open_delay(450)
      .trigger(row.w_full())
      .content(this.card(worker, steps, t, now));
  }

  card(worker, steps, t, now = Date.now()) {
    const section = (label, top = 10) => div().pt(top).pb(2).text_size(10.5).font_semibold().text_color(t.dim).child(label);
    const body = v_flex()
      .w(WORKER_CARD_WIDTH)
      .p(14)
      .gap(2)
      .bg(t.popover)
      .text_color(t.foreground)
      .border_1()
      .border_color(t.input)
      .rounded(10)
      .shadow_lg()
      .child(div().text_size(13.5).font_bold().truncate().child(worker.description));
    const own = drawnSpan(worker, this.spanOf(worker), now);
    const when = !own
      ? null
      : worker.state === "running"
        ? `running for ${workerDuration(now - own.start)}`
        : `${worker.state === "stopped" ? "stopped" : "done"} after ${workerDuration(own.end - own.start)}`;
    if (when) body.child(div().text_size(12).text_color(t.muted).truncate().child(when));

    const lanes = workerLanes(steps, (s) => this.spanOf(s), now);
    if (steps.length && !lanes.some((l) => l.spans.length))
      body.child(div().pt(8).text_size(12).text_color(t.dim).child(this.loading ? "Loading…" : "No times yet"));
    else if (steps.length) {
      // The steps sit close under the title, their rows tight in a block of their own.
      body.child(section("STEPS", 4));
      body.child(v_flex().children(lanes.map((lane) => this.laneRow(lane, t))));
      body.child(section("TIMELINE"));
      body.child(this.timeline(lanes, own, now, t, worker.state === "running"));
    }

    return body;
  }

  // One type in the list: its color, its name, its minutes, and a mark only when it was
  // stopped. Running shows in the timeline, whose bar reaches up to now, and how often a
  // type ran shows there too, as its bars.
  laneRow(lane, t) {
    const mark = lane.state === "stopped" ? "✕" : "";
    return h_flex()
      .h(16)
      .gap(7)
      .items_center()
      .text_size(12)
      .child(div().size(8).flex_none().rounded_full().bg(t[lane.color]))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(lane.type))
      .child(div().w(12).flex_none().text_color(t.dim).child(mark))
      .child(
        div()
          .w(58)
          .flex_none()
          .text_right()
          .text_color(t.muted)
          .child(lane.spans.length ? workerDuration(lane.total) : "–"),
      );
  }

  // One lane per type, its steps as bars over the Worker's whole run, and the clock
  // times at both ends, "now" at the right while the Worker or a step still runs. A Worker
  // without times of its own spans its steps.
  timeline(lanes, own, now, t, workerRuns = false) {
    const all = lanes.flatMap((l) => l.spans);
    const from = own?.start ?? Math.min(...all.map((s) => s.start));
    const to = Math.max(own?.end ?? 0, ...all.map((s) => s.end), from + 60000);
    const x = (at) => ((at - from) / (to - from)) * WORKER_LANE_WIDTH;
    const lane = (l) =>
      div()
        .relative()
        .w(WORKER_LANE_WIDTH)
        .h(6)
        .mb(4)
        .flex_none()
        .rounded(3)
        .bg(t.border)
        .children(
          l.spans.map((s) =>
            div()
              .absolute()
              .top(0)
              .left(x(s.start))
              .w(Math.max(2, x(s.end) - x(s.start)))
              .h(6)
              .rounded(3)
              .bg(t[l.color]),
          ),
        );
    const running = workerRuns || lanes.some((l) => l.state === "running");
    return v_flex()
      .children(lanes.map(lane))
      .child(
        h_flex()
          .w(WORKER_LANE_WIDTH)
          .justify_between()
          .text_size(10.5)
          .text_color(t.dim)
          .child(clockTime(from))
          .child(running ? "now" : clockTime(to)),
      );
  }
}
