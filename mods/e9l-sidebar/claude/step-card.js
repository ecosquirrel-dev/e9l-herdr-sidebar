// The hover card over a Claude helper that is no Worker (a planner, a code writer, a
// reviewer): what it is, how long it ran and how many tool calls it made, a chart of
// those calls over its run, so pauses show (waiting on a test, on a helper of its own),
// and, while it runs, what it does now. Read from its transcript like a Worker's card:
// timestamps, and its tool calls' names and descriptions; calls are only counted.
import { div } from "gpui-kit";
import { v_flex, h_flex, HoverCard } from "gpui-base";
import * as fs from "fs/promises";
import { transcriptSpan, transcriptActivity, transcriptCalls, workerDuration, workerNow, clockTime } from "./worker-card.js";

const STEP_CARD_WIDTH = 240;
const STEP_CHART_WIDTH = STEP_CARD_WIDTH - 28; // card padding on both sides
const STEP_CHART_HEIGHT = 30; // tallest bar
const STEP_BARS = 24;
const STEP_TTL_MS = 5000; // a running helper's transcript is read again after this

// Tool calls per slice of a run: `count` slices from `start` to `end`, each the number of
// calls made in it. A call outside the run counts in the nearest slice.
export function callBuckets(times, start, end, count = STEP_BARS) {
  const out = Array.from({ length: count }, () => 0);
  const span = Math.max(1, end - start);
  for (const at of times) {
    if (!Number.isFinite(at)) continue;
    out[Math.min(count - 1, Math.max(0, Math.floor(((at - start) / span) * count)))]++;
  }
  return out;
}

export class StepCards {
  constructor(read = (file) => fs.readFile(file, "utf8")) {
    this.read = read;
    this.steps = new Map(); // helper id -> { at, span, activity, times, final, loading }
  }

  // Called when the pointer reaches the helper's row: reads its transcript, unless it
  // ended and was read already, or runs and was read a moment ago.
  want(helper, cx, now = Date.now()) {
    const kept = this.steps.get(helper.id);
    if (!helper.transcript || kept?.loading || (kept && (kept.final || now - kept.at < STEP_TTL_MS))) return;
    this.steps.set(helper.id, { ...kept, loading: true });
    cx.spawn(async (cx) => {
      let entry = { at: now, span: null, activity: null, times: [], final: false, loading: false };
      try {
        const text = await this.read(helper.transcript);
        const span = transcriptSpan(text);
        entry = {
          ...entry,
          span,
          // Only when each call was made is kept, never what it was.
          times: transcriptCalls(text).map((call) => call.at),
          activity: helper.state === "running" ? transcriptActivity(text) : null,
          final: helper.state !== "running" && span !== null,
        };
      } catch {
        // No transcript yet, or unreadable: the card says so.
      }
      this.steps.set(helper.id, entry);
      cx.notify();
    });
  }

  // The helper's row wrapped in its card, both as wide as their place (see worker-card.js).
  wrap(row, helper, t, now = Date.now()) {
    return HoverCard.new(`step-card-${helper.id}`)
      .w_full()
      .anchor("left_center")
      .open_delay(450)
      .trigger(row.w_full())
      .content(this.card(helper, t, now));
  }

  card(helper, t, now = Date.now()) {
    const entry = this.steps.get(helper.id);
    const body = v_flex()
      .w(STEP_CARD_WIDTH)
      .p(14)
      .gap(2)
      .bg(t.popover)
      .text_color(t.foreground)
      .border_1()
      .border_color(t.input)
      .rounded(10)
      .shadow_lg()
      .child(div().text_size(13.5).font_bold().truncate().child(helper.description));
    const kind = [helper.type, helper.model].filter(Boolean).join(" · ");
    if (kind) body.child(div().text_size(12).text_color(t.muted).truncate().child(kind));
    if (!entry?.span)
      return body.child(div().pt(6).text_size(12).text_color(t.dim).child(entry?.loading || !entry ? "Loading…" : "No times yet"));

    const running = helper.state === "running";
    const end = running ? now : entry.span.end;
    const took = workerDuration(end - entry.span.start);
    const when = running ? `running for ${took}` : `${helper.state === "stopped" ? "stopped" : "done"} after ${took}`;
    const calls = entry.times.length;
    body.child(div().text_size(12).text_color(t.muted).truncate().child(`${when} · ${calls} ${calls === 1 ? "call" : "calls"}`));
    body.child(this.chart(callBuckets(entry.times, entry.span.start, end), t));
    body.child(
      h_flex()
        .w(STEP_CHART_WIDTH)
        .justify_between()
        .text_size(10.5)
        .text_color(t.dim)
        .child(clockTime(entry.span.start))
        .child(running ? "now" : clockTime(end)),
    );

    // Last, what it does right now while it runs, wrapped over as many lines as it needs.
    const doing = running ? workerNow(entry.activity, now) : null;
    if (doing)
      body.child(
        h_flex()
          .pt(10)
          .gap(6)
          .items_start()
          .text_size(12)
          .child(div().flex_none().font_semibold().text_color(t.working).child("Now"))
          .child(div().flex_1().min_w(0).text_color(t.foreground).child(doing)),
      );
    return body;
  }

  // One bar per slice of the run, busier slices taller and more opaque, as the space
  // card's commit bars are; a slice without a call is a thin line, so pauses show.
  chart(counts, t) {
    const max = Math.max(1, ...counts);
    const gap = 2;
    const bar = (STEP_CHART_WIDTH - gap * (counts.length - 1)) / counts.length;
    return h_flex()
      .w(STEP_CHART_WIDTH)
      .h(STEP_CHART_HEIGHT)
      .mt(10)
      .mb(2)
      .flex_none()
      .gap(gap)
      .items_end()
      .children(
        counts.map((c) =>
          div()
            .w(bar)
            .flex_none()
            .h(c ? Math.max(3, (c / max) * STEP_CHART_HEIGHT) : 1)
            .rounded(2)
            .bg(c ? t.ansi4 : t.border)
            .when(c > 0, (el) => el.opacity(0.45 + 0.55 * (c / max))),
        ),
      );
  }
}
