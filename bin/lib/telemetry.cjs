"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const MAX_BUFFER = 256 * 1024 * 1024;
const DIFF_EXCLUDES = [":(exclude)openspec/changes/**", ":(exclude).tmp/**"];
// Markdown não roda nem é testado: fica fora do Diff_Hash para que a sincronização de docs
// (concluir-change) depois da homologação não invalide o hash homologado. Continua no diffStat.
const HASH_EXCLUDES = [":(exclude,glob)**/*.md"];

const SENSITIVE_PATH_REGEXES = [
  /(^|\/)migrations?\//i,
  /(^|\/)(auth|security|permissions?|rbac|rls|tenant)\b/i,
  /(^|\/)(dockerfile|docker-compose|compose\.ya?ml)/i,
  /(^|\/)\.claude\/settings\.json$/i,
  /(^|\/)(package\.json|pnpm-workspace\.yaml|[^/]+\.csproj)$/i,
  /(^|\/)\.env(\.|$)/i
];

function git(args, cwd, env) {
  try {
    return execFileSync("git", args, {
      cwd,
      env: env || process.env,
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch (e) {
    const detail = e.stderr ? String(e.stderr).trim() : e.message;
    throw new Error(`git ${args.join(" ")} falhou em ${cwd}: ${detail}`);
  }
}

function safeGit(args, cwd) {
  try {
    return git(args, cwd).trim();
  } catch (_) {
    return null;
  }
}

function isExcludedPath(file) {
  const norm = file.replace(/\\/g, "/");
  return norm.startsWith("openspec/changes/") || norm.startsWith(".tmp/");
}

// Diff único (HEAD -> working tree, incluindo arquivos novos) calculado num índice temporário,
// para não alterar o índice real do usuário.
function collectDiff(targetRoot, extraExcludes) {
  const hasHead = safeGit(["rev-parse", "--verify", "-q", "HEAD"], targetRoot) !== null;
  const head = hasHead ? safeGit(["rev-parse", "--short", "HEAD"], targetRoot) : "sem-commit";
  const realIndex = path.resolve(targetRoot, git(["rev-parse", "--git-path", "index"], targetRoot).trim());

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-kit-index-"));
  const tmpIndex = path.join(tmpDir, "index");
  try {
    const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
    if (fs.existsSync(realIndex)) fs.copyFileSync(realIndex, tmpIndex);
    else if (hasHead) git(["read-tree", "HEAD"], targetRoot, env);

    // Excludes só no diff: no `add`, um exclude que nomeia caminho ignorado (ex.: .tmp/ no
    // .gitignore) faz o git abortar com "paths are ignored".
    const addPathspec = ["--", "."];
    const pathspec = ["--", ".", ...DIFF_EXCLUDES];
    const hashPathspec = [...pathspec, ...(extraExcludes || [])];
    const diffFlags = ["--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];
    const run = (args) => git(["-c", "core.quotepath=false", ...args], targetRoot, env);

    if (hasHead) {
      run(["add", "-A", "-N", ...addPathspec]);
      const diff = run(["diff", "HEAD", ...diffFlags, ...pathspec]);
      return {
        head,
        hasHead,
        diff,
        hashDiff: extraExcludes ? run(["diff", "HEAD", ...diffFlags, ...hashPathspec]) : diff,
        stat: run(["diff", "HEAD", "--stat", "--no-color", ...pathspec]).trim()
      };
    }
    run(["add", "-A", ...addPathspec]);
    const diff = run(["diff", "--cached", ...diffFlags, ...pathspec]);
    return {
      head,
      hasHead,
      diff,
      hashDiff: extraExcludes ? run(["diff", "--cached", ...diffFlags, ...hashPathspec]) : diff,
      stat: run(["diff", "--cached", "--stat", "--no-color", ...pathspec]).trim()
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function parseDirtyFiles(porcelain) {
  return porcelain
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const body = line.slice(3).trim();
      const renamed = body.includes(" -> ") ? body.split(" -> ").pop() : body;
      return renamed.replace(/^"|"$/g, "");
    })
    .filter((f) => !isExcludedPath(f));
}

function collectTelemetry(targetRoot) {
  if (safeGit(["rev-parse", "--is-inside-work-tree"], targetRoot) !== "true") {
    return {
      isGit: false,
      error: "Diretorio alvo nao e um repositorio Git."
    };
  }

  const branch = safeGit(["rev-parse", "--abbrev-ref", "HEAD"], targetRoot) || "unknown";
  const porcelain = git(["-c", "core.quotepath=false", "status", "--porcelain", "-uall"], targetRoot);
  const { head, diff: fullDiff, hashDiff, stat } = collectDiff(targetRoot, HASH_EXCLUDES);
  const dirtyFiles = parseDirtyFiles(porcelain);

  const hashOf = (d) => crypto.createHash("sha256").update(`${head}\n${d}`).digest("hex").slice(0, 12);
  const diffHash = hashOf(hashDiff);
  // Hash da v2.3.0 (com .md): o gate do close ainda o aceita para changes homologadas antes da v2.3.1.
  const diffHashLegacy = hashOf(fullDiff);

  const sensitiveTouched = dirtyFiles.filter((f) => SENSITIVE_PATH_REGEXES.some((re) => re.test(f.replace(/\\/g, "/"))));

  // Inspecao deterministica de integridade de testes e supressoes no diff
  const testIntegrityAlerts = [];
  let currentFile = "";
  let removedAssertions = 0;
  let addedAssertions = 0;
  const assertionRe = /\b(Assert\.|expect\s*\(|Should[A-Z]\w*|\.Should\(\))/g;
  const skipRe = /\b(it|test|describe)\.(skip|only)\s*\(|\b(xit|xtest|xdescribe|fit|fdescribe)\s*\(|\[(Fact|Theory|Test)\s*\([^)]*Skip\s*=|\[Ignore\b/;
  const suppressRe = /@ts-(ignore|nocheck|expect-error)|eslint-disable|biome-ignore|#pragma\s+warning\s+disable/;

  const isTestPath = (p) => /(^|\/)(tests?|__tests__|e2e|[^/]*\.Tests)\//i.test(p)
    || /\.(test|spec|e2e)\.[jt]sx?$/i.test(p)
    || /(Test|Tests|Spec)\.cs$/i.test(p);

  for (const line of fullDiff.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice(6).trim();
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      const body = line.slice(1);
      if (isTestPath(currentFile)) {
        const m = body.match(assertionRe);
        if (m) addedAssertions += m.length;
        if (skipRe.test(body)) {
          testIntegrityAlerts.push(`skip/only adicionado em ${currentFile}`);
        }
      }
      if (suppressRe.test(body)) {
        testIntegrityAlerts.push(`supressao de lint/tipo/compilador adicionada em ${currentFile}`);
      }
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      if (isTestPath(currentFile)) {
        const m = line.slice(1).match(assertionRe);
        if (m) removedAssertions += m.length;
      }
    }
  }

  if (removedAssertions > addedAssertions) {
    testIntegrityAlerts.push(`saldo negativo de assertions em testes (-${removedAssertions} / +${addedAssertions})`);
  }

  // Sugestao deterministica de suites tocadas a partir das extensoes/pastas
  const hints = new Set();
  for (const f of dirtyFiles) {
    const norm = f.replace(/\\/g, "/").toLowerCase();
    if (norm.endsWith(".cs") || norm.endsWith(".csproj")) hints.add("dotnet");
    if (norm.endsWith(".tsx") || norm.endsWith(".jsx") || norm.includes("/web/") || norm.includes("/frontend/")) hints.add("frontend");
    if (norm.includes("e2e/") || norm.endsWith(".e2e.ts") || norm.includes("playwright")) hints.add("e2e");
    if (norm.endsWith(".ts") || norm.endsWith(".js") || norm.endsWith(".cjs")) hints.add("node");
    if (norm.endsWith(".sql") || norm.includes("migrations/")) hints.add("database");
  }

  return {
    isGit: true,
    target: targetRoot,
    branch,
    head,
    diffHash,
    diffHashLegacy,
    dirtyCount: dirtyFiles.length,
    dirtyFiles,
    diffStat: stat || "sem alteracoes tracked",
    sensitiveTouched,
    riskEscalation: sensitiveTouched.length > 0 ? "HIGH (sensitive_paths tocados)" : "normal",
    testIntegrity: {
      ok: testIntegrityAlerts.length === 0,
      addedAssertions,
      removedAssertions,
      alerts: Array.from(new Set(testIntegrityAlerts))
    },
    suitesHint: Array.from(hints)
  };
}

// Extrai do diff blocos contíguos de linhas adicionadas: [{ file, firstLine, text }].
function parseAddedRuns(diff) {
  const runs = [];
  let file = null;
  let lineNo = 0;
  let run = null;
  const flush = () => {
    if (run) runs.push({ file: run.file, firstLine: run.firstLine, text: run.lines.join("\n") });
    run = null;
  };

  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      flush();
      file = null;
    } else if (line.startsWith("+++ ")) {
      flush();
      file = line.startsWith("+++ b/") ? line.slice(6).trim() : null;
    } else if (line.startsWith("@@")) {
      flush();
      const m = line.match(/\+(\d+)/);
      lineNo = m ? Number(m[1]) : 1;
    } else if (!file || line.startsWith("--- ")) {
      continue;
    } else if (line.startsWith("+")) {
      if (!run) run = { file, firstLine: lineNo, lines: [] };
      run.lines.push(line.slice(1));
      lineNo++;
    } else if (line.startsWith(" ")) {
      flush();
      lineNo++;
    } else {
      flush();
    }
  }
  flush();
  return runs;
}

// Lê guardrails.ternary de .ai/project.yaml (regex mínima); default block.
function readTernaryMode(targetRoot) {
  try {
    const yaml = fs.readFileSync(path.join(targetRoot, ".ai", "project.yaml"), "utf8");
    const section = yaml.match(/^guardrails:[ \t]*(?:#.*)?\r?\n((?:[ \t]+.*(?:\r?\n|$)|[ \t]*(?:\r?\n|$))*)/m);
    const value = section && section[1].match(/^[ \t]+ternary:[ \t]*["']?(block|warn|off)["']?/m);
    return value ? value[1] : "block";
  } catch (_) {
    return "block";
  }
}

function lintDiff(targetRoot, kitRoot) {
  const { inspect } = require(path.join(kitRoot, "core", ".claude", "hooks", "regras-mecanicas.cjs"));
  const ternary = readTernaryMode(targetRoot);
  const { diff } = collectDiff(targetRoot);
  const findings = [];
  for (const run of parseAddedRuns(diff)) {
    for (const f of inspect(run.file, run.text, "", { ternary, firstLine: run.firstLine })) {
      findings.push({ arquivo: run.file, ...f });
    }
  }
  return findings;
}

module.exports = { collectTelemetry, collectDiff, parseAddedRuns, lintDiff, SENSITIVE_PATH_REGEXES };
