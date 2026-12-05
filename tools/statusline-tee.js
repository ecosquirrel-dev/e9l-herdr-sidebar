#!/usr/bin/env node
// Sits between Claude Code and the real status line command: keeps a copy of the JSON
// Claude Code sends, for e9l Sidebar's session card, and hands it on unchanged.
//
//   "statusLine": { "type": "command",
//     "command": "node <repo>/tools/statusline-tee.js oh-my-posh claude --config <theme>" }
//
// The copy goes to ~/.claude/statusline/<session_id>.json, replaced atomically, so the
// sidebar never reads half a file. Everything after the script's path is the command
// that draws the line; without one, the script prints nothing.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk));
process.stdin.on("end", () => {
  const raw = Buffer.concat(chunks).toString("utf8");
  keep(raw);
  const [command, ...args] = process.argv.slice(2);
  if (!command) return;
  const drawn = spawnSync(command, args, { input: raw, encoding: "utf8", windowsHide: true });
  if (drawn.stdout) process.stdout.write(drawn.stdout);
  if (drawn.stderr) process.stderr.write(drawn.stderr);
  process.exitCode = drawn.status ?? 1;
});

// A failed copy must never cost the status line: errors are swallowed.
function keep(raw) {
  try {
    const id = JSON.parse(raw)?.session_id;
    // Only a plain id names a file: nothing in it may climb out of the folder.
    if (typeof id !== "string" || !/^[\w-]+$/.test(id)) return;
    const dir = path.join(os.homedir(), ".claude", "statusline");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.json`);
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, raw);
    fs.renameSync(temp, file);
  } catch {
    // The line still draws.
  }
}
