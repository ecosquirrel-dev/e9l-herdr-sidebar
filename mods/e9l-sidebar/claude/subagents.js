// Claude Code sub-agents (the Agent tool's helpers) under the Claude terminal that started them.
// They run inside the claude process, so Herdr never sees them as terminals. Claude Code
// writes them to disk instead: the terminal's foreground pid names `~/.claude/sessions/<pid>.json`
// (its sessionId and folder), and each helper of that session has a
// `~/.claude/projects/<folder slug>/<sessionId>/subagents/agent-<id>.meta.json`.
import { terminals, readTextFile, home, hc } from "herdr";
import * as fs from "fs/promises";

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

// The helpers to draw: running ones, every ancestor of those, so a finished Worker keeps
// its still running children on its branch, and every descendant of a drawn helper, so a
// running Worker shows its finished steps too. A Worker that ends takes its branch with it.
export function claudeShown(list) {
  const byId = new Map(list.map((c) => [c.id, c]));
  const keep = new Set();
  for (const c of list) {
    if (c.state !== "running") continue;
    // A parent chain always ends: each step goes to a helper not kept yet.
    for (let at = c; at && !keep.has(at.id); at = byId.get(at.parent)) keep.add(at.id);
  }
  // Each pass adds at least one helper or stops, so this ends within list.length passes.
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of list)
      if (!keep.has(c.id) && keep.has(c.parent)) {
        keep.add(c.id);
        grew = true;
      }
  }
  return list.filter((c) => keep.has(c.id));
}

// A helper's name without the run number Claude gave it: "#2299 Test Writer #2" -> "#2299 Test Writer".
export const claudeRepeatBase = (description) => String(description ?? "").replace(/\s*#\d+\s*$/, "");
// That run number, or null: "#2299 Test Writer #2" -> 2.
const repeatNumber = (description) => {
  const m = /#(\d+)\s*$/.exec(String(description ?? ""));
  return m ? Number(m[1]) : null;
};

// The state one row shows for every run of a repeated helper, runs in the order first seen.
// Running while any run still runs; otherwise how the last run ended.
export function claudeRepeatState(runs) {
  if (runs.some((r) => r.state === "running")) return "running";
  return runs.at(-1)?.state ?? "done";
}

// Siblings that are runs of the same helper ("Test Writer #1", "Test Writer #2" under one
// Worker) become one row: it keeps the first run's place and id, so the row and its fold
// stay put, and counts up its number. The later runs' children hang under that row.
// A run joins only with the very same name or the next number: "Worker #2299" after
// "Worker #2301" names another issue, not a second run.
export function claudeRepeats(list) {
  const first = new Map(); // parent + base name -> the row that stands for every run
  const alias = new Map(); // a later run's id -> the row's id
  const rows = [];
  for (const c of list) {
    const key = `${alias.get(c.parent) ?? c.parent}\n${claudeRepeatBase(c.description)}`;
    const row = first.get(key);
    const again = row && (c.description === row.description || repeatNumber(c.description) === row.runs.length + 1);
    if (!again) {
      const own = { ...c, parent: alias.get(c.parent) ?? c.parent, runs: [c] };
      if (!row) first.set(key, own);
      rows.push(own);
      continue;
    }
    alias.set(c.id, row.id);
    row.runs.push(c);
  }
  return rows.map((row) =>
    row.runs.length === 1
      ? row
      : { ...row, description: `${claudeRepeatBase(row.description)} #${row.runs.length}`, state: claudeRepeatState(row.runs) },
  );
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
    this.sessions = new Map(); // terminal address -> its Claude Code session id, for the session card
    this.jobs = new Map(); // background job id -> its session { sessionId, cwd }
    this.firstSeen = new Map(); // helper key -> order of first sight, for a stable list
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
      // The session ids are part of what is drawn: a row gets its session card, or a
      // card for its new session after /clear, only when the view draws again.
      const before = JSON.stringify([...this.sessions]);
      const keep = new Set();
      const next = new Map();
      // A terminal on another machine (`vps/t7`) keeps its files there.
      const live = terminals().filter((k) => k.state === "live" && !String(k.address).includes("/") && isClaude(k));
      for (const k of live) {
        const shown = claudeShown(await this.read(k, now, keep));
        if (shown.length) next.set(k.address, shown);
      }
      for (const key of this.firstSeen.keys()) if (!keep.has(key)) this.firstSeen.delete(key);
      const liveAddresses = new Set(live.map((k) => k.address));
      for (const address of this.pids.keys()) if (!liveAddresses.has(address)) this.pids.delete(address);
      for (const address of this.sessions.keys()) if (!liveAddresses.has(address)) this.sessions.delete(address);
      const changed =
        JSON.stringify([...next]) !== JSON.stringify([...this.visible]) || JSON.stringify([...this.sessions]) !== before;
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
    this.sessions.set(k.address, session.sessionId);
    const own = await this.helpersOf(session, keep);
    // A session can hand its work to a background job (`parkedJobId`): the job runs as a
    // process of its own, outside any terminal, with a session of its own, and the helpers
    // it starts are written there. They show under the terminal that parked the job.
    const job = session.parkedJobId ? await this.jobSession(session.parkedJobId) : null;
    const out = job ? [...own, ...(await this.helpersOf(job, keep))] : own;
    return out.sort((x, y) => this.firstSeen.get(x.id) - this.firstSeen.get(y.id));
  }

  // The session of a background job, from the `jobId` in its ~/.claude/sessions/<pid>.json.
  // Found once, kept: a job keeps its session for as long as it runs.
  async jobSession(jobId) {
    if (this.jobs.has(jobId)) return this.jobs.get(jobId);
    let names;
    try {
      names = await fs.readdir(`${home()}/.claude/sessions`);
    } catch {
      return null;
    }
    for (const name of names.filter((n) => n.endsWith(".json"))) {
      const s = parseJSON(await readTextFile(`${home()}/.claude/sessions/${name}`));
      if (s?.jobId !== jobId || !s.sessionId || !s.cwd) continue;
      const job = { sessionId: s.sessionId, cwd: s.cwd };
      this.jobs.set(jobId, job);
      return job;
    }
    return null;
  }

  // The helpers one session wrote, from its subagents folder.
  async helpersOf(session, keep) {
    const dir = `${home()}/.claude/projects/${claudeSlug(session.cwd)}/${session.sessionId}/subagents`;
    // A session without helpers yet has no folder.
    let names;
    try {
      names = await fs.readdir(dir);
    } catch {
      return [];
    }
    const out = [];
    for (const name of names.filter((n) => n.endsWith(CLAUDE_META))) {
      const base = name.slice(0, -CLAUDE_META.length);
      const key = `${session.sessionId}/${base}`;
      // Read on every poll, ended or not: a resumed helper (SendMessage) turns running again.
      const meta = parseJSON(await readTextFile(`${dir}/${name}`));
      if (!meta) continue;
      keep.add(key);
      if (!this.firstSeen.has(key)) this.firstSeen.set(key, this.counter++);
      out.push({
        id: key,
        description: meta.description || meta.name || meta.agentType || "Sub-agent",
        type: meta.agentType ?? null,
        model: meta.model ?? null,
        // A helper started by another helper names it; the view hangs it under that one.
        parent: meta.parentAgentId ? `${session.sessionId}/agent-${meta.parentAgentId}` : null,
        state: claudeSubagentState(meta),
        // Its transcript, beside the meta file: a Worker's card reads only its timestamps.
        transcript: `${dir}/${base}.jsonl`,
        // Read again by the transcript pane, so it knows when the helper ends.
        meta: `${dir}/${name}`,
      });
    }
    return out;
  }
}
