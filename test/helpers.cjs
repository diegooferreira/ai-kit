"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const HOOKS = path.join(ROOT, "core", ".claude", "hooks");
const CLI = path.join(ROOT, "bin", "ai-kit.cjs");

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ai-kit-test-${prefix}-`));
}

function rmDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function runHook(name, payload, env) {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const r = spawnSync(process.execPath, [path.join(HOOKS, name)], {
    input: raw,
    encoding: "utf8",
    env: { ...process.env, ...env }
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function runCli(args, opts) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", ...opts });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

function initRepo(dir) {
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@t.t");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(dir, "README.md"), "# t\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

module.exports = { ROOT, HOOKS, CLI, tmpDir, rmDir, runHook, runCli, git, initRepo, write };
