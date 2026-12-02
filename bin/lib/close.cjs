"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");
const { collectTelemetry } = require("./telemetry.cjs");

const VALID_TYPES = ["feat", "fix", "refactor", "docs", "test", "chore"];

class CloseError extends Error {}

function fail(msg) {
  throw new CloseError(msg);
}

function git(cwd, args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    const detail = e.stderr ? String(e.stderr).trim() : e.message;
    throw new CloseError(`git ${args.join(" ")} falhou em ${cwd}: ${detail}`);
  }
}

function gitOk(cwd, args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

function mainCheckout(cwd) {
  const out = git(cwd, ["worktree", "list", "--porcelain"]);
  const first = out.split(/\r?\n/).find((l) => l.startsWith("worktree "));
  if (!first) fail("Nao foi possivel resolver o checkout principal (git worktree list vazio).");
  return first.slice("worktree ".length).trim();
}

function mainBranchOf(mainRoot) {
  return git(mainRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
}

function samePath(a, b) {
  const n = (p) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return n(a) === n(b);
}

function readIfExists(file) {
  try { return fs.readFileSync(file, "utf8"); } catch (_) { return null; }
}

function runShell(cmd, cwd) {
  const r = spawnSync(cmd, { cwd, shell: true, stdio: "inherit" });
  return r.status === 0;
}

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = {};
  if (!m) return fm;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_]+):\s*(.*?)\s*(?:#.*)?$/);
    if (kv) fm[kv[1]] = kv[2].trim();
  }
  return fm;
}

function proposalTitle(changeDir) {
  const text = readIfExists(path.join(changeDir, "proposal.md"));
  if (!text) return null;
  const h = text.match(/^#\s+(.+)$/m);
  if (!h) return null;
  return h[1].replace(/^(proposta|proposal|change)\s*[:\-—]\s*/i, "").trim() || null;
}

// Gates deterministicos, na ordem; o primeiro que falhar interrompe.
function runGates(ctx) {
  const { change, workDir, changeDir, cfg } = ctx;

  const entrega = readIfExists(path.join(changeDir, "entrega.md"));
  if (entrega === null) fail(`Gate 1: entrega.md ausente em ${changeDir}. Devolva ao /aplicar-change.`);
  if (!/^\s*[-*]?\s*\**Status\**\s*:\**\s*pronta para arquivar\b/im.test(entrega)) {
    fail("Gate 1: entrega.md sem 'Status: pronta para arquivar'. Devolva ao /aplicar-change.");
  }

  const hashMatch = entrega.match(/^\s*[-*]?\s*\**Diff_Hash\**\s*:\**\s*`?([0-9a-f]{12})`?/im);
  if (!hashMatch) fail("Gate 2: entrega.md sem Diff_Hash (12 hex).");
  const tel = collectTelemetry(workDir);
  if (!tel.isGit) fail(`Gate 2: ${tel.error}`);
  if (tel.diffHash !== hashMatch[1]) {
    fail(`Gate 2: Diff_Hash divergente (entrega.md=${hashMatch[1]}, atual=${tel.diffHash}). O codigo mudou apos o ultimo teste; revalide.`);
  }
  if (!tel.testIntegrity.ok) fail(`Gate 2: Test_integrity com alerta: ${tel.testIntegrity.alerts.join("; ")}`);

  const tasks = readIfExists(path.join(changeDir, "tasks.md"));
  if (tasks === null) fail("Gate 3: tasks.md ausente.");
  const open = tasks.split(/\r?\n/).filter((l) => /^\s*[-*]\s*\[ \]/.test(l));
  if (open.length) fail(`Gate 3: tasks.md com ${open.length} item(ns) abertos:\n${open.slice(0, 5).join("\n")}`);

  const handoff = readIfExists(path.join(changeDir, "handoff.md"));
  if (handoff === null) fail("Gate 4: handoff.md ausente.");
  const status = parseFrontmatter(handoff).status;
  if (status !== "HOMOLOGADO") fail(`Gate 4: handoff status '${status || "?"}', esperado HOMOLOGADO.`);

  if (ctx.hasOpenspec) {
    if (!runShell(`openspec validate ${change} --strict`, workDir)) fail("Gate 5: openspec validate --strict falhou.");
  } else {
    console.warn("AVISO: CLI openspec nao encontrado; gate 5 (validate) pulado.");
  }

  const sanity = cfg.commands && cfg.commands.sanity_build;
  if (sanity) {
    if (!runShell(sanity, workDir)) fail("Gate 6: commands.sanity_build falhou.");
  }
  return tel;
}

function hasCommand(name) {
  const r = spawnSync(`${name} --version`, { shell: true, stdio: "ignore" });
  return r.status === 0;
}

function runClose(change, opts, deps) {
  if (!change || !/^[a-z0-9][a-z0-9-]*$/.test(change)) fail("Uso: ai-kit close <change> [--target <dir>] [--type <tipo>] [--message <resumo>]");
  const type = opts.type || null;
  if (type && !VALID_TYPES.includes(type)) fail(`--type invalido: ${type} (use ${VALID_TYPES.join("|")})`);

  const workDir = path.resolve(opts.target || ".");
  if (!fs.existsSync(workDir)) fail(`Diretorio alvo inexistente: ${workDir}`);
  const changeDir = path.join(workDir, "openspec", "changes", change);
  if (!fs.existsSync(changeDir)) fail(`Change nao encontrada: ${changeDir}`);

  const cfg = deps.parseProjectYaml(path.join(workDir, ".ai", "project.yaml"));
  const hasOpenspec = opts.hasOpenspec !== undefined ? opts.hasOpenspec : hasCommand("openspec");

  const mainRoot = mainCheckout(workDir);
  const branch = git(workDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const inWorktree = !samePath(mainRoot, workDir);
  const mainBranch = mainBranchOf(mainRoot);
  if (!inWorktree && branch === mainBranch) fail(`Ja esta na branch principal (${mainBranch}) do checkout principal; nada a integrar. Use uma branch/worktree dedicada.`);

  const tel = runGates({ change, workDir, changeDir, cfg, hasOpenspec });
  console.log(`Gates OK (Diff_Hash ${tel.diffHash}).`);

  const summary = opts.message || proposalTitle(changeDir) || change;
  if (hasOpenspec) {
    if (!runShell(`openspec archive ${change} --yes`, workDir)) fail("openspec archive falhou.");
  } else {
    console.warn("AVISO: CLI openspec nao encontrado; archive pulado.");
  }

  const commitMsg = `${type || "feat"}: [${change}] ${summary}`;
  git(workDir, ["add", "-A", "--", ".", ":(exclude).tmp", ":(exclude).worktrees"]);
  if (git(workDir, ["status", "--porcelain"])) git(workDir, ["commit", "-m", commitMsg]);
  const commitHash = git(workDir, ["rev-parse", "--short", "HEAD"]);

  if (git(mainRoot, ["status", "--porcelain"])) fail(`Checkout principal (${mainRoot}) sujo; limpe/commite e rode 'ai-kit close ${change}' de novo (commit da change ja feito: ${commitHash}).`);

  if (branch !== mainBranch) {
    git(mainRoot, ["checkout", mainBranch]);
    const m = gitOk(mainRoot, ["merge", "--no-ff", branch, "-m", `merge: [${change}] integra branch na ${mainBranch}`]);
    if (!m.ok) {
      gitOk(mainRoot, ["merge", "--abort"]);
      const conflicts = gitOk(mainRoot, ["diff", "--name-only", "--diff-filter=U"]).out;
      fail(`Merge com conflito, abortado.${conflicts ? `\nArquivos: ${conflicts}` : ""}\n${m.err}`);
    }
  }
  const mergeHash = git(mainRoot, ["rev-parse", "--short", "HEAD"]);

  let push = "pulado (remote origin nao configurado)";
  if (gitOk(mainRoot, ["remote", "get-url", "origin"]).ok) {
    const hasUp = gitOk(mainRoot, ["rev-parse", "--abbrev-ref", "@{u}"]).ok;
    const p = gitOk(mainRoot, hasUp ? ["push"] : ["push", "-u", "origin", mainBranch]);
    push = p.ok ? "ok" : `FALHOU (${p.err.split(/\r?\n/).pop()})`;
  }

  let worktree = "n/a";
  if (inWorktree) {
    process.chdir(mainRoot); // o cwd dentro do worktree trava a remocao no Windows
    const w = gitOk(mainRoot, ["worktree", "remove", workDir]);
    if (w.ok) worktree = "removido";
    else {
      worktree = "mantido";
      console.warn(`AVISO: nao foi possivel remover o worktree (${w.err}). Feche o VS Code e rode \`git worktree remove ${workDir}\`.`);
    }
  }
  let branchDel = "n/a";
  if (branch !== mainBranch) {
    const b = gitOk(mainRoot, ["branch", "-d", branch]);
    branchDel = b.ok ? "apagada" : `mantida (${b.err})`;
  }

  console.log(`\nChange ${change} concluida.`);
  console.log(`Commit: ${commitHash} | Merge/HEAD ${mainBranch}: ${mergeHash}`);
  console.log(`Push: ${push} | Worktree: ${worktree} | Branch: ${branchDel}`);
  return { commitHash, mergeHash, push, worktree, branchDel };
}

function runCloseCli(args, deps) {
  const opts = { target: ".", type: null, message: null };
  let change = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--target" && args[i + 1]) opts.target = args[++i];
    else if (a === "--type" && args[i + 1]) opts.type = args[++i];
    else if (a === "--message" && args[i + 1]) opts.message = args[++i];
    else if (!a.startsWith("-") && !change) change = a;
  }
  try {
    runClose(change, opts, deps);
  } catch (e) {
    if (e instanceof CloseError) {
      console.error(`ai-kit close: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
}

module.exports = { runClose, runCloseCli, CloseError };
