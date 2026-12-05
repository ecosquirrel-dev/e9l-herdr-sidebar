// The hover card over a space row: its GitHub repository, local state, latest release,
// the number of open issues and pull requests, and commits per day for the last 14 days.
// Data loads when the pointer reaches the row and is kept for a minute per checkout.
import { div } from "gpui-kit";
import { v_flex, h_flex, HoverCard } from "gpui-base";
import { exec } from "herdr";
import { githubRepository } from "../git/pr-status.js";

const CARD_TTL_MS = 60000; // one GitHub read per checkout and minute at most
const CARD_TIMEOUT_MS = 10000; // a hung Git or gh call must not keep the card loading
const DAYS = 14; // commit activity window
const CARD_WIDTH = 230;
const BAR_WIDTH = CARD_WIDTH - 28; // card padding on both sides
const SPARK_HEIGHT = 30; // tallest commit bar

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? "1 day ago" : `${d} days ago`;
};

// "Nov 22": a day, for the start of the commit bars.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dayLabel(ms) {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

async function gh(args) {
  const r = await exec("gh", args, { timeout: CARD_TIMEOUT_MS });
  if (r.code !== 0) throw new Error((r.stderr || "gh failed").trim());
  return JSON.parse(r.stdout || "null");
}

// Everything the card shows for one checkout. Parts that fail stay null; the card says so.
async function readCard(folder, on) {
  const git = (args) => exec("git", ["--no-optional-locks", ...args], { cwd: folder, on, timeout: CARD_TIMEOUT_MS });
  const remote = await git(["remote", "get-url", "origin"]);
  const repo = remote.code === 0 ? githubRepository(remote.stdout) : null;
  const [status, log] = await Promise.all([
    git(["status", "--porcelain"]),
    git(["log", `--since=${DAYS}.days`, "--format=%cd", "--date=short"]),
  ]);
  const card = {
    repo,
    changed: status.code === 0 ? status.stdout.split(/\r?\n/).filter(Boolean).length : null,
    commits: null,
    release: null,
    issues: null,
    prs: null,
    error: null,
  };
  if (log.code === 0) {
    const perDay = {};
    for (const d of log.stdout.split(/\r?\n/).filter(Boolean)) perDay[d] = (perDay[d] ?? 0) + 1;
    card.commits = Array.from({ length: DAYS }, (_, i) => {
      const day = new Date(Date.now() - (DAYS - 1 - i) * 86400000).toISOString().slice(0, 10);
      return perDay[day] ?? 0;
    });
  }
  if (!repo) return card;
  const [release, issues, prs] = await Promise.allSettled([
    gh(["release", "list", "--repo", repo, "--limit", "1", "--json", "tagName,publishedAt"]),
    gh(["issue", "list", "--repo", repo, "--state", "open", "--limit", "500", "--json", "number"]),
    gh(["pr", "list", "--repo", repo, "--state", "open", "--limit", "200", "--json", "number"]),
  ]);
  if (release.status === "fulfilled") card.release = release.value?.[0] ?? false;
  if (issues.status === "fulfilled") card.issues = issues.value.length;
  if (prs.status === "fulfilled") card.prs = prs.value.length;
  const failed = [release, issues, prs].find((p) => p.status === "rejected");
  if (failed) card.error = failed.reason?.message ?? "GitHub unavailable";
  return card;
}

export class SpaceCards {
  constructor() {
    this.cards = new Map(); // checkout key -> { at, data, loading }
  }

  // Called when the pointer reaches a row: loads its card unless a fresh one is kept.
  want(key, folder, on, cx) {
    const kept = this.cards.get(key);
    if (kept?.loading || (kept && Date.now() - kept.at < CARD_TTL_MS)) return;
    this.cards.set(key, { ...kept, loading: true });
    cx.spawn(async (cx) => {
      let data;
      try {
        data = await readCard(folder, on);
      } catch (e) {
        data = { error: e.message };
      }
      this.cards.set(key, { at: Date.now(), data, loading: false });
      cx.notify();
    });
  }

  // The row wrapped in a hover card. `g` is the row's Git facts (branch, ahead, behind).
  wrap(row, id, key, name, g, t, color) {
    return HoverCard.new(`space-card-${id}`)
      .anchor("left_center")
      .open_delay(450)
      .trigger(row)
      .content(this.card(key, name, g, t, color));
  }

  card(key, name, g, t, color) {
    const entry = this.cards.get(key);
    const d = entry?.data;
    const section = (label) => div().pt(10).pb(4).text_size(10.5).font_semibold().text_color(t.dim).child(label);
    const line = (text, color = t.muted) => div().text_size(12).text_color(color).truncate().child(text);
    const body = v_flex().w(CARD_WIDTH).p(14).gap(2).bg(t.popover).text_color(t.foreground)
      .border_1().border_color(t.input).rounded(10).shadow_lg()
      .child(div().text_size(13.5).font_bold().truncate().child(name));
    if (!d) return body.child(line(entry?.loading ? "Loading…" : "No data"));

    body.child(line(d.repo ?? "no GitHub remote", t.dim));
    if (g) {
      const local = [g.branch, g.ahead ? `↑${g.ahead}` : "", g.behind ? `↓${g.behind}` : ""].filter(Boolean).join(" ");
      const dirty = d.changed ? ` · ${d.changed} ${d.changed === 1 ? "file" : "files"} changed` : " · clean";
      body.child(line(local + (d.changed === null ? "" : dirty)));
    }
    if (d.release) body.child(line(`Release ${d.release.tagName} · ${ago(d.release.publishedAt)}`));
    else if (d.release === false) body.child(line("No release yet", t.dim));

    if (d.issues != null || d.prs != null) {
      // Number and label share one size, so they sit on one line; only the number is bold.
      const count = (label, n) => h_flex().gap(5).items_center().text_size(12.5)
        .child(div().font_bold().text_color(n ? t.foreground : t.dim).child(n == null ? "–" : String(n)))
        .child(div().text_color(t.muted).child(label));
      body.child(h_flex().pt(10).gap(18).items_center().child(count("open issues", d.issues)).child(count("open PRs", d.prs)));
    }
    if (d.commits) {
      const total = d.commits.reduce((a, b) => a + b, 0);
      body.child(section(`COMMITS  ${DAYS} days · ${total}`));
      body.child(this.sparkline(d.commits, t, color));
      // The ends of the bars: the day of the oldest, and now for today's.
      body.child(h_flex().w(BAR_WIDTH).justify_between().text_size(10.5).text_color(t.dim)
        .child(dayLabel(Date.now() - (DAYS - 1) * 86400000)).child("now"));
    }
    if (d.error) body.child(div().pt(8).text_size(11).text_color(t.blocked).truncate().child(d.error));
    return body;
  }

  // One bar per day, oldest left, in the space's own color; busier days are taller and
  // more opaque. An empty day is a thin line.
  sparkline(counts, t, color = t.accent) {
    const max = Math.max(1, ...counts);
    const gap = 2;
    const bar = (BAR_WIDTH - gap * (counts.length - 1)) / counts.length;
    return h_flex().w(BAR_WIDTH).h(SPARK_HEIGHT).mb(2).flex_none().gap(gap).items_end()
      .children(counts.map((c) => div().w(bar).flex_none()
        .h(c ? Math.max(3, (c / max) * SPARK_HEIGHT) : 1).rounded(2).bg(c ? color : t.border)
        .when(c > 0, (el) => el.opacity(0.45 + 0.55 * (c / max)))));
  }
}
