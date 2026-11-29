// Claude Code sub-agents (the Agent tool's helpers) under the Claude terminal that started them.
// They run inside the claude process, so Herdr never sees them as terminals. Claude Code
// writes them to disk instead: the terminal's foreground pid names `~/.claude/sessions/<pid>.json`
// (its sessionId and folder), and each helper of that session has a
// `~/.claude/projects/<folder slug>/<sessionId>/subagents/agent-<id>.meta.json`.
import { terminals, readTextFile, home, hc } from "herdr";
import * as fs from "fs/promises";

// A finished helper stays this long after the sidebar saw it end, so a glance catches what just finished.
const CLAUDE_LINGER_MS = 10 * 60000;
// How long a terminal's foreground pid from `hc get` is trusted before asking again.
const CLAUDE_PID_TTL_MS = 60000;
const CLAUDE_META = ".meta.json";

// Claude Code's project folder name: every character outside A-Z, a-z and 0-9 becomes "-".
export const claudeSlug = (cwd) => String(cwd ?? "").replace(/[^A-Za-z0-9]/g, "-");

// A meta file says `finished` or `stoppedByUser` once the helper ends; neither means it still runs.
export function claudeSubagentState(meta) {
  if (meta?.stoppedByUser) return "stopped";
  if (meta?.finished) return "done";
  return "running";
}

const isClaude = (k) =>
  k.report?.app === "claude-code" || k.status?.app === "claude-code" || k.agent === "claude-code" || k.program?.key === "claude";

const parseJSON = (text) => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

export class ClaudeSubagents {
  constructor() {
    this.visible = new Map(); // terminal address -> helpers shown under it
    this.pids = new Map(); // terminal address -> { pid, at }
    this.metas = new Map(); // helper key -> meta, only for ended helpers, whose files no longer change
    this.seenRunning = new Set(); // helpers seen running, so their end gets a time
    this.ended = new Map(); // helper key -> when the sidebar saw it end (ms)
    this.firstSeen = new Map(); // helper key -> order of first sight, for a stable list
    this.primed = new Set(); // terminal addresses read at least once
    this.counter = 0;
    this.busy = false;
  }

  // The helpers to draw under a terminal.
  list(address) {
    return this.visible.get(address) ?? [];
  }

  // Reads every local Claude terminal's helpers. True when what is shown changed.
  async poll(now = Date.now()) {
    if (this.busy) return false;
    this.busy = true;
    try {
      const keep = new Set();
      const next = new Map();
      // A terminal on another machine (`vps/t7`) keeps its files there.
      const live = terminals().filter((k) => k.state === "live" && !String(k.address).includes("/") && isClaude(k));
      for (const k of live) {
        const shown = (await this.read(k, now, keep)).filter(
          (c) => c.state === "running" || (c.endedAt !== null && now - c.endedAt < CLAUDE_LINGER_MS),
        );
        if (shown.length) next.set(k.address, shown);
      }
      for (const map of [this.metas, this.ended, this.firstSeen]) for (const key of map.keys()) if (!keep.has(key)) map.delete(key);
      for (const key of this.seenRunning) if (!keep.has(key)) this.seenRunning.delete(key);
      const liveAddresses = new Set(live.map((k) => k.address));
      for (const address of this.pids.keys()) if (!liveAddresses.has(address)) this.pids.delete(address);
      for (const address of this.primed) if (!liveAddresses.has(address)) this.primed.delete(address);
      const changed = JSON.stringify([...next]) !== JSON.stringify([...this.visible]);
      this.visible = next;
      return changed;
    } finally {
      this.busy = false;
    }
  }

  // The claude process: the terminal's foreground program, from Herdr's record or else `hc get`.
  async pidOf(k, now) {
    if (k.foreground?.pid) return k.foreground.pid;
    const cached = this.pids.get(k.address);
    if (cached && now - cached.at < CLAUDE_PID_TTL_MS) return cached.pid;
    let pid = null;
    try {
      pid = parseJSON((await hc(["get", k.address, "--json"])).stdout)?.foreground?.pid ?? null;
    } catch {
      pid = null;
    }
    this.pids.set(k.address, { pid, at: now });
    return pid;
  }

  async read(k, now, keep) {
    const pid = await this.pidOf(k, now);
    if (!pid) return [];
    const session = parseJSON(await readTextFile(`${home()}/.claude/sessions/${pid}.json`));
    if (!session?.sessionId || !session.cwd) return [];
    const dir = `${home()}/.claude/projects/${claudeSlug(session.cwd)}/${session.sessionId}/subagents`;
    // Helpers already over when a terminal is first read stay hidden: the sidebar didn't see them end.
    // A session without helpers yet has no folder, and still counts as read.
    const primed = this.primed.has(k.address);
    this.primed.add(k.address);
    let names;
    try {
      names = await fs.readdir(dir);
    } catch {
      return [];
    }
    const out = [];
    for (const name of names.filter((n) => n.endsWith(CLAUDE_META))) {
      const key = `${session.sessionId}/${name.slice(0, -CLAUDE_META.length)}`;
      let meta = this.metas.get(key);
      if (!meta) {
        meta = parseJSON(await readTextFile(`${dir}/${name}`));
        if (!meta) continue;
        if (claudeSubagentState(meta) !== "running") this.metas.set(key, meta);
      }
      const state = claudeSubagentState(meta);
      keep.add(key);
      if (!this.firstSeen.has(key)) {
        this.firstSeen.set(key, this.counter++);
        // New since this terminal was first read and already over: it ran between two polls.
        if (primed && state !== "running") this.ended.set(key, now);
      }
      if (state === "running") this.seenRunning.add(key);
      else if (this.seenRunning.has(key) && !this.ended.has(key)) this.ended.set(key, now);
      out.push({
        id: key,
        description: meta.description || meta.name || meta.agentType || "Sub-agent",
        type: meta.agentType ?? null,
        model: meta.model ?? null,
        state,
        endedAt: this.ended.get(key) ?? null,
      });
    }
    return out.sort((x, y) => this.firstSeen.get(x.id) - this.firstSeen.get(y.id));
  }
}
