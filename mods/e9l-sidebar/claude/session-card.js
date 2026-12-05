// The hover card over a Claude Code session's row: its model and effort, what it cost,
// and three rings, for how full its context is and how much of the 5-hour and 7-day
// limits is used. Claude Code hands these only to its status line, so
// tools/statusline-tee.js keeps a copy per session in ~/.claude/statusline/<id>.json;
// the card reads that copy when the pointer reaches the row.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, HoverCard } from "gpui-base";
import { readTextFile, home } from "herdr";

const SESSION_CARD_WIDTH = 260; // three rings of 72 and their gaps inside the padding
const SETTINGS_TTL_MS = 60000; // Claude Code's settings, for the compact point, change rarely
const SESSION_CARD_TTL_MS = 3000; // the status line rewrites the copy on every answer
const RING_SIZE = 52; // room for the percentage inside the context's inner ring

// "268.9K", "1.2M", "950"; a round figure without its ".0": "400K", "1M".
export function sessionTokens(n) {
  if (!Number.isFinite(n)) return null;
  const short = (v, unit) => `${v.toFixed(1).replace(/\.0$/, "")}${unit}`;
  if (n >= 1e6) return short(n / 1e6, "M");
  if (n >= 1e3) return short(n / 1e3, "K");
  return String(Math.round(n));
}

// When a limit's window starts over, from its `resets_at` in epoch seconds: "resets 3h".
export function sessionResets(resetsAt, now) {
  if (!Number.isFinite(resetsAt)) return null;
  const m = Math.max(0, Math.round((resetsAt * 1000 - now) / 60000));
  if (m < 60) return `resets ${m}m`;
  const h = Math.round(m / 60);
  return h < 24 ? `resets ${h}h` : `resets ${Math.round(h / 24)}d`;
}

// Whether a Claude Code version is at least `want` ("2.1.336"), part by part.
const atLeast = (version, want) => {
  const a = String(version ?? "").split(".").map(Number);
  const b = want.split(".").map(Number);
  for (let i = 0; i < b.length; i++) if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i];
  return true;
};

// Where the session's auto-compact sets in, in tokens, or null when it doesn't before
// the window's end. `configured` is the person's `autoCompactWindow` for the model, from
// Claude Code's settings. Without it the point is worked back from `used_percentage`,
// which from Claude Code 2.1.336 on measures the way to auto-compact (before, the share
// of the whole window, which tells nothing about compact), rounded to 10K.
export function compactPoint(status, configured = null) {
  const ctx = status?.context_window ?? {};
  const size = ctx.context_window_size ?? null;
  let at = Number.isFinite(configured) && configured > 0 ? configured : null;
  if (at === null && atLeast(status?.version, "2.1.336") && ctx.used_percentage > 0 && ctx.total_input_tokens > 0)
    at = Math.round((ctx.total_input_tokens * 100) / ctx.used_percentage / 10000) * 10000;
  return at !== null && (size === null || at < size * 0.95) ? at : null;
}

// The rings from a status line copy: each its percentage (null when unknown), its name
// and the line beneath it. Compact (how far to auto-compact, when it sets in before the
// window's end), Window (the share of the model's whole window), then the limits.
//
// A limit shows only when Claude Code sends it: a window it has no figures for, or
// whose reset has passed, is left out of the copy, and then off the card.
export function sessionRings(status, now, configuredCompact = null) {
  const ctx = status?.context_window ?? {};
  const tokens = ctx.total_input_tokens ?? 0;
  const size = ctx.context_window_size ?? null;
  const compactAt = compactPoint(status, configuredCompact);
  const used = (of) => `${sessionTokens(tokens)} / ${sessionTokens(of)}`;
  const context = [
    ...(compactAt ? [{ label: "Compact", percent: (100 * tokens) / compactAt, detail: used(compactAt) }] : []),
    size
      ? { label: "Window", percent: (100 * tokens) / size, detail: used(size) }
      : { label: "Window", percent: ctx.used_percentage ?? null, detail: sessionTokens(ctx.total_input_tokens) },
  ];
  const limits = [
    ["five_hour", "5h"],
    ["seven_day", "7d"],
  ]
    .filter(([window]) => status?.rate_limits?.[window])
    .map(([window, label]) => {
      const w = status.rate_limits[window];
      return { label, percent: w.used_percentage ?? null, detail: sessionResets(w.resets_at, now) };
    });
  return [...context, ...limits];
}

// Green, yellow from half, red from four fifths.
const ringColor = (p) => (p >= 80 ? "ansi1" : p >= 50 ? "ansi3" : "ansi2");

export class SessionCards {
  constructor(read = readTextFile) {
    this.read = read;
    this.status = new Map(); // session id -> { at, data, loading }
    this.compactWindows = { at: -Infinity, byModel: {} }; // model id -> autoCompactWindow
  }

  // The person's `autoCompactWindow` for a model, from `modelSettings` in Claude Code's
  // settings, else the one for every model; null when neither is set.
  compactFor(model) {
    const { byModel } = this.compactWindows;
    return byModel[model] ?? byModel["*"] ?? null;
  }

  // Reads the compact windows from ~/.claude/settings.json, at most once a minute.
  async readCompactWindows(now) {
    if (now - this.compactWindows.at < SETTINGS_TTL_MS) return;
    const byModel = {};
    try {
      const settings = JSON.parse((await this.read(`${home()}/.claude/settings.json`)) ?? "null") ?? {};
      if (Number.isFinite(settings.autoCompactWindow)) byModel["*"] = settings.autoCompactWindow;
      for (const [model, own] of Object.entries(settings.modelSettings ?? {}))
        if (Number.isFinite(own?.autoCompactWindow)) byModel[model] = own.autoCompactWindow;
    } catch {
      // Unreadable settings: the compact point is worked back from the status line.
    }
    this.compactWindows = { at: now, byModel };
  }

  // Called when the pointer reaches a session's row: reads its status copy unless a
  // fresh one is kept.
  want(id, cx, now = Date.now()) {
    const kept = this.status.get(id);
    if (kept?.loading || (kept && now - kept.at < SESSION_CARD_TTL_MS)) return;
    this.status.set(id, { ...kept, loading: true });
    cx.spawn(async (cx) => {
      let data = null;
      try {
        data = JSON.parse((await this.read(`${home()}/.claude/statusline/${id}.json`)) ?? "null");
      } catch {
        data = null;
      }
      await this.readCompactWindows(now);
      this.status.set(id, { at: now, data, loading: false });
      cx.notify();
    });
  }

  // The session's row wrapped in its card, both as wide as their place (see worker-card.js).
  wrap(row, id, name, t, now = Date.now()) {
    return HoverCard.new(`session-card-${id}`)
      .w_full()
      .anchor("left_center")
      .open_delay(450)
      .trigger(row.w_full())
      .content(this.card(id, name, t, now));
  }

  card(id, name, t, now = Date.now()) {
    const entry = this.status.get(id);
    const s = entry?.data;
    const cost = Number.isFinite(s?.cost?.total_cost_usd) ? `$${s.cost.total_cost_usd.toFixed(2)}` : null;
    const body = v_flex()
      .w(SESSION_CARD_WIDTH)
      .p(14)
      .gap(2)
      .bg(t.popover)
      .text_color(t.foreground)
      .border_1()
      .border_color(t.input)
      .rounded(10)
      .shadow_lg()
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(div().flex_1().min_w(0).text_size(13.5).font_bold().truncate().child(name))
          .when(Boolean(cost), (el) => el.child(div().flex_none().text_size(12).text_color(t.muted).child(cost))),
      );
    if (!s)
      return body.child(
        div()
          .text_size(12)
          .text_color(t.dim)
          .child(entry?.loading ? "Loading…" : "No status yet: the status line passes it on through tools/statusline-tee.js."),
      );
    const model = [s.model?.display_name, s.effort?.level].filter(Boolean).join(" · ");
    if (model) body.child(div().text_size(12).text_color(t.muted).truncate().child(model));
    return body.child(
      h_flex()
        .pt(12)
        // Up to four rings, as many as there are figures: centred, a fixed step apart, and
        // their columns aligned at the top, so a ring whose lines beneath run longer
        // doesn't push the others down.
        .justify_center()
        .items_start()
        .flex_wrap()
        .gap(4)
        .children(sessionRings(s, now, this.compactFor(s.model?.id)).map((ring) => this.ring(ring, t))),
    );
  }

  // A ring filled to its percentage in 5% steps (icons/ring-000.svg … ring-100.svg) over a
  // full ring in `border`, the percentage in its middle, its name and details beneath.
  // With `outer` (the context's share of the whole window), that fills the outer ring and
  // the percentage fills a second ring inside it (icons/ring-in-*.svg).
  ring({ label, percent, detail }, t) {
    const p = percent == null ? null : Math.max(0, Math.min(100, percent));
    // An svg is a native element that doesn't take absolute placement as a div does: each
    // layer is a div pinned over the whole box, holding its svg at the box's size.
    const layer = (file, color) =>
      div()
        .absolute()
        .top(0)
        .left(0)
        .size(RING_SIZE)
        .child(svg(`mods/e9l-sidebar/icons/${file}.svg`).size(RING_SIZE).text_color(color));
    // The track and, from 5% on, the arc in the color of how full it is.
    const step = p == null ? 0 : Math.round(p / 5) * 5;
    const layers = [layer("ring-100", t.border), ...(step > 0 ? [layer(`ring-${String(step).padStart(3, "0")}`, t[ringColor(p)])] : [])];
    return v_flex()
      .w(72)
      .items_center()
      .gap(1)
      .child(
        div()
          .relative()
          .size(RING_SIZE)
          .flex_none()
          // The box centres its one flowing child, the percentage; the rings lie over it.
          .flex()
          .items_center()
          .justify_center()
          .children(layers)
          .child(div().text_size(11).font_semibold().child(p == null ? "–" : `${Math.round(p)}%`)),
      )
      .child(div().pt(2).text_size(12).text_color(t.foreground).child(label))
      .child(div().text_size(10.5).text_color(t.dim).child(detail ?? " "));
  }
}
