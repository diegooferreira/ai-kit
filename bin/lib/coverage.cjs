"use strict";

// `ai-kit coverage <dotnet|react>`: roda os testes, une os relatórios, grava em .tmp/cobertura/<suite>/
// e imprime só o resumo. Exit: 0 ok, 1 teste/build falhou, 2 não foi possível medir, 3 alterado abaixo do piso.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const yaml = require("./yaml.cjs");

const EXIT = { OK: 0, FALHOU: 1, NAO_MEDIDA: 2, ABAIXO_DO_PISO: 3 };
const DEFAULT_FLOORS = { critical: 100, default: 80 };
const DEFAULT_CRITICAL = ["**/*UseCases/**", "**/*Services/**", "**/*Validators/**"];
const SKIP_DIRS = new Set(["bin", "obj", "node_modules", ".git", ".tmp", "dist", "coverage", "TestResults", ".worktrees"]);
const CODE_FILE = { dotnet: /\.cs$/i, react: /\.(ts|tsx|js|jsx)$/i };
const TEST_FILE = /(\.(test|spec)\.[jt]sx?$)|((^|\/)(__tests__|tests?|e2e)\/)|(\.Tests?\/)|(Tests?\.cs$)|(\.d\.ts$)/i;
const MAX_ITEMS = 30;

class NotMeasured extends Error {}

const toPosix = (p) => String(p).replace(/\\/g, "/");

function read(file) {
  try { return fs.readFileSync(file, "utf8"); } catch (_) { return null; }
}

function findFiles(dir, match, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) findFiles(full, match, out);
    } else if (match.test(e.name)) out.push(full);
  }
  return out;
}

// Procura `rel` em `dir` e nos pais, até `stop`.
function findUp(dir, stop, rel) {
  let cur = path.resolve(dir);
  const limit = path.resolve(stop);
  for (;;) {
    const candidate = path.join(cur, rel);
    if (fs.existsSync(candidate)) return candidate;
    if (cur === limit || path.dirname(cur) === cur) return null;
    cur = path.dirname(cur);
  }
}

function globToRegex(glob) {
  let out = "";
  const g = toPosix(glob);
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === "*" && g[i + 1] === "*") {
      if (g[i + 2] === "/") { out += "(?:.*/)?"; i += 2; }
      else { out += ".*"; i++; }
    } else if (ch === "*") out += "[^/]*";
    else if (ch === "?") out += "[^/]";
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, "i");
}

// --- Coletores -------------------------------------------------------------------------------

function dotnetProjects(dir, root) {
  const projects = [];
  for (const file of findFiles(dir, /\.(cs|fs|vb)proj$/i)) {
    const props = findUp(path.dirname(file), root, "Directory.Build.props");
    const text = `${read(file) || ""}\n${props ? read(props) : ""}`;
    const isTest = /Microsoft\.NET\.Test\.Sdk|coverlet\.|<IsTestProject>\s*true/i.test(text);
    if (!isTest) continue;
    let collector = null;
    if (/coverlet\.collector/i.test(text)) collector = "collector";
    else if (/coverlet\.msbuild/i.test(text)) collector = "msbuild";
    projects.push({ file, collector });
  }
  return projects;
}

function reactTooling(dir, root) {
  const vitest = findUp(dir, root, path.join("node_modules", "vitest", "package.json"));
  let provider = null;
  for (const name of ["v8", "istanbul"]) {
    if (findUp(dir, root, path.join("node_modules", "@vitest", `coverage-${name}`, "package.json"))) {
      provider = name;
      break;
    }
  }
  return { vitest, provider };
}

// Motivo pelo qual não dá para medir, ou null. Usado também pelo `ai-kit doctor`.
function collectorIssue(stack, dir, root) {
  if (!fs.existsSync(dir)) return `pasta "${toPosix(path.relative(root, dir))}" não existe`;
  if (stack === "dotnet") {
    const projects = dotnetProjects(dir, root);
    if (projects.length === 0) return "nenhum projeto de teste .NET encontrado";
    const missing = projects.filter((p) => !p.collector).map((p) => path.basename(p.file));
    if (missing.length) return `sem coverlet.collector/coverlet.msbuild em: ${missing.join(", ")}`;
    return null;
  }
  if (stack === "react") {
    const tooling = reactTooling(dir, root);
    if (!tooling.vitest) return "vitest não instalado (node_modules/vitest)";
    if (!tooling.provider) return "falta @vitest/coverage-v8 ou @vitest/coverage-istanbul";
    return null;
  }
  return `stack "${stack}" não suportada (use dotnet ou react)`;
}

// --- Relatórios ------------------------------------------------------------------------------

function fileData(map, file) {
  if (!map.has(file)) map.set(file, { lines: new Map(), branches: new Map() });
  return map.get(file);
}

// União: linha coberta em qualquer relatório conta como coberta.
function addLine(data, line, hits) {
  data.lines.set(line, Math.max(data.lines.get(line) || 0, hits));
}

// Os relatórios não dizem qual branch foi coberto: entre relatórios vale o maior (pode subestimar).
function addBranch(data, key, covered, total) {
  const prev = data.branches.get(key) || [0, 0];
  data.branches.set(key, [Math.max(prev[0], covered), Math.max(prev[1], total)]);
}

function decodeXml(s) {
  return String(s)
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decodeXml(m[1]) : null;
}

// Caminho relativo ao repositório com `/`; null se estiver fora dele.
function repoRelative(file, root) {
  const f = toPosix(file);
  const r = toPosix(path.resolve(root)).replace(/\/+$/, "");
  if (f.toLowerCase().startsWith(`${r.toLowerCase()}/`)) return f.slice(r.length + 1);
  if (/^([a-z]:)?\//i.test(f)) return null;
  return f.replace(/^\.\//, "");
}

function resolveCoberturaFile(filename, sources, root) {
  if (/^([a-zA-Z]:)?[\\/]/.test(filename)) return repoRelative(filename, root);
  const joined = sources.map((s) => `${toPosix(s).replace(/\/+$/, "")}/${toPosix(filename)}`);
  const existing = joined.find((j) => fs.existsSync(j));
  return repoRelative(existing || joined[0] || filename, root);
}

function addCobertura(map, xml, root) {
  const sources = [...xml.matchAll(/<source>([^<]*)<\/source>/g)].map((m) => decodeXml(m[1].trim())).filter(Boolean);
  for (const cls of xml.matchAll(/<class\s[^>]*>[\s\S]*?<\/class>/g)) {
    const open = cls[0].slice(0, cls[0].indexOf(">") + 1);
    const filename = attr(open, "filename");
    const file = filename && resolveCoberturaFile(filename, sources, root);
    if (!file || /(^|\/)obj\//.test(file)) continue;
    const data = fileData(map, file);
    for (const m of cls[0].matchAll(/<line\s[^>]*>/g)) {
      const line = Number(attr(m[0], "number"));
      addLine(data, line, Number(attr(m[0], "hits")));
      const cond = (attr(m[0], "condition-coverage") || "").match(/\((\d+)\/(\d+)\)/);
      if (cond) addBranch(data, String(line), Number(cond[1]), Number(cond[2]));
    }
  }
}

// Formato coverage-final.json do istanbul/v8.
function addIstanbul(map, json, root) {
  for (const [key, entry] of Object.entries(json)) {
    const file = repoRelative(entry.path || key, root);
    if (!file) continue;
    const data = fileData(map, file);
    for (const [id, loc] of Object.entries(entry.statementMap || {})) {
      addLine(data, loc.start.line, Number((entry.s || {})[id] || 0));
    }
    for (const [id, hits] of Object.entries(entry.b || {})) {
      addBranch(data, id, hits.filter((h) => h > 0).length, hits.length);
    }
  }
}

function parseTrx(xml) {
  const counters = (xml.match(/<Counters\s[^>]*>/) || [""])[0];
  const total = Number(attr(counters, "total") || 0);
  const executed = Number(attr(counters, "executed") || 0);
  const passed = Number(attr(counters, "passed") || 0);
  const failures = [];
  for (const m of xml.matchAll(/<UnitTestResult\s[^>]*?(?:\/>|>[\s\S]*?<\/UnitTestResult>)/g)) {
    const open = m[0].slice(0, m[0].indexOf(">") + 1);
    if (attr(open, "outcome") !== "Failed") continue;
    const message = (m[0].match(/<Message>([\s\S]*?)<\/Message>/) || [])[1] || "";
    failures.push(`${attr(open, "testName")}: ${oneLine(decodeXml(message))}`);
  }
  return { passed, failed: executed - passed, skipped: total - executed, failures };
}

function parseVitest(json) {
  const failures = [];
  for (const suite of json.testResults || []) {
    const failed = (suite.assertionResults || []).filter((a) => a.status === "failed");
    for (const a of failed) {
      failures.push(`${path.basename(suite.name)} › ${a.fullName}: ${oneLine((a.failureMessages || [])[0])}`);
    }
    if (suite.status === "failed" && failed.length === 0) {
      failures.push(`${path.basename(suite.name)}: ${oneLine(suite.message)}`);
    }
  }
  return {
    passed: json.numPassedTests || 0,
    failed: Math.max(json.numFailedTests || 0, failures.length),
    skipped: (json.numPendingTests || 0) + (json.numTodoTests || 0),
    failures
  };
}

function oneLine(text) {
  return String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 2).join(" ").slice(0, 200);
}

function errorTail(output) {
  const lines = String(output).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errors = lines.filter((l) => /error|exception|fail|falh|erro/i.test(l));
  return [...new Set(errors.length ? errors : lines)].slice(-10).map((l) => l.slice(0, 300));
}

// --- Execução --------------------------------------------------------------------------------

function defaultExec(command, args, cwd) {
  const r = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new NotMeasured(`não foi possível executar "${command}": ${r.error.message}`);
  return { status: r.status === null ? 1 : r.status, output: `${r.stdout || ""}\n${r.stderr || ""}` };
}

function runDotnet({ root, dir, rawDir, exec }) {
  const totals = { passed: 0, failed: 0, skipped: 0, failures: [] };
  const map = new Map();
  let reports = 0;
  dotnetProjects(dir, root).forEach((project, i) => {
    const out = path.join(rawDir, String(i));
    fs.mkdirSync(out, { recursive: true });
    const args = ["test", project.file, "--nologo", "--verbosity", "minimal", "--results-directory", out, "--logger", "trx"];
    // O piso é conferido aqui: o threshold do projeto não pode derrubar a execução.
    if (project.collector === "msbuild") {
      args.push("/p:CollectCoverage=true", "/p:CoverletOutputFormat=cobertura", `/p:CoverletOutput=${toPosix(out)}/`, "/p:Threshold=0");
    } else {
      args.push("--collect:XPlat Code Coverage");
    }
    const r = exec("dotnet", args, root);
    let failedHere = 0;
    for (const trx of findFiles(out, /\.trx$/i)) {
      const t = parseTrx(read(trx));
      failedHere += t.failed;
      totals.passed += t.passed;
      totals.failed += t.failed;
      totals.skipped += t.skipped;
      totals.failures.push(...t.failures);
    }
    if (r.status !== 0 && failedHere === 0) {
      totals.failed++;
      totals.failures.push(`${path.basename(project.file)}: dotnet test saiu com ${r.status} (build ou execução)`, ...errorTail(r.output));
    }
    for (const xml of findFiles(out, /cobertura\.xml$/i)) {
      addCobertura(map, read(xml), root);
      reports++;
    }
  });
  return { totals, map, reports };
}

function hasCoverageInclude(dir) {
  return ["vitest.config", "vite.config"].some((base) =>
    ["ts", "mts", "js", "mjs", "cjs"].some((ext) =>
      /coverage\s*:\s*\{[\s\S]*?\binclude\s*:/.test(read(path.join(dir, `${base}.${ext}`)) || "")));
}

function runReact({ root, dir, rawDir, exec }) {
  const tooling = reactTooling(dir, root);
  const pkg = JSON.parse(read(tooling.vitest));
  const bin = typeof pkg.bin === "string" ? pkg.bin : (pkg.bin || {}).vitest || "vitest.mjs";
  const resultsFile = path.join(rawDir, "testes.json");
  const coverageDir = path.join(rawDir, "coverage");
  const args = [
    path.join(path.dirname(tooling.vitest), bin), "run",
    "--reporter=json", `--outputFile=${resultsFile}`,
    "--coverage.enabled=true", `--coverage.provider=${tooling.provider}`,
    "--coverage.reporter=json", `--coverage.reportsDirectory=${coverageDir}`,
    "--coverage.reportOnFailure=true",
    "--coverage.thresholds.lines=0", "--coverage.thresholds.functions=0",
    "--coverage.thresholds.branches=0", "--coverage.thresholds.statements=0"
  ];
  // Sem include, o Vitest 3+ ignora arquivos que nenhum teste importa.
  if (fs.existsSync(path.join(dir, "src")) && !hasCoverageInclude(dir)) {
    args.push("--coverage.include=src/**/*.{ts,tsx,js,jsx}");
  }
  const r = exec(process.execPath, args, dir);

  let totals = { passed: 0, failed: 0, skipped: 0, failures: [] };
  const results = read(resultsFile);
  if (results) totals = parseVitest(JSON.parse(results));
  const onlyThreshold = /does not meet .*threshold/i.test(r.output);
  if (r.status !== 0 && totals.failed === 0 && !onlyThreshold) {
    totals.failed++;
    totals.failures.push(`vitest saiu com ${r.status}`, ...errorTail(r.output));
  }

  const map = new Map();
  const finalReport = read(path.join(coverageDir, "coverage-final.json"));
  if (finalReport) addIstanbul(map, JSON.parse(finalReport), root);
  return { totals, map, reports: finalReport ? 1 : 0 };
}

// --- Avaliação -------------------------------------------------------------------------------

function git(root, args) {
  const r = spawnSync("git", ["-C", root, "-c", "core.quotepath=false", ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

// Alterados = branch desde a principal + não commitados + novos. null fora de um repositório git.
function changedFiles(root) {
  if (git(root, ["rev-parse", "--git-dir"]) === null) return null;
  const originHead = (git(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]) || "").replace(/^origin\//, "");
  const main = [originHead, "main", "master"].find((b) => b && git(root, ["rev-parse", "--verify", "-q", `refs/heads/${b}`]) !== null);
  const base = (main && git(root, ["merge-base", "HEAD", main])) || "HEAD";
  const diff = git(root, ["diff", "--name-only", "--relative", "--diff-filter=d", base]) || "";
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard"]) || "";
  return [...new Set(`${diff}\n${untracked}`.split(/\r?\n/).filter(Boolean).map(toPosix))];
}

function percent(covered, total) {
  return total === 0 ? null : Math.floor((covered / total) * 1000) / 10;
}

function fileTotals(data) {
  const uncovered = [...data.lines].filter(([, hits]) => hits === 0).map(([line]) => line).sort((a, b) => a - b);
  const branches = [...data.branches.values()];
  return {
    lines: data.lines.size,
    covered: data.lines.size - uncovered.length,
    branchTotal: branches.reduce((acc, b) => acc + b[1], 0),
    branchCovered: branches.reduce((acc, b) => acc + b[0], 0),
    uncovered
  };
}

function evaluate({ map, config, changed, stack, relDir }) {
  const exclude = config.exclude.map(globToRegex);
  const critical = config.critical.map(globToRegex);
  const isExcluded = (f) => exclude.some((re) => re.test(f));
  const groupOf = (f) => (critical.some((re) => re.test(f)) ? "critical" : "default");

  const groups = {};
  for (const name of ["critical", "default"]) {
    groups[name] = { floor: config.floors[name], lines: 0, covered: 0, branchTotal: 0, branchCovered: 0 };
  }
  const files = new Map();
  for (const [file, data] of map) {
    if (isExcluded(file) || TEST_FILE.test(file)) continue;
    const t = fileTotals(data);
    files.set(file, t);
    const g = groups[groupOf(file)];
    for (const key of ["lines", "covered", "branchTotal", "branchCovered"]) g[key] += t[key];
  }
  for (const g of Object.values(groups)) {
    g.percent = percent(g.covered, g.lines);
    g.branchPercent = percent(g.branchCovered, g.branchTotal);
  }

  const below = [];
  const noData = [];
  const prefix = relDir ? `${relDir}/` : "";
  const lower = new Map([...files.keys()].map((f) => [f.toLowerCase(), f]));
  for (const file of changed || []) {
    if (!file.startsWith(prefix) || !CODE_FILE[stack].test(file) || TEST_FILE.test(file) || isExcluded(file)) continue;
    const known = lower.get(file.toLowerCase());
    if (!known) { noData.push(file); continue; }
    const t = files.get(known);
    const floor = config.floors[groupOf(known)];
    const value = percent(t.covered, t.lines);
    if (value !== null && value < floor) below.push({ file, percent: value, floor, uncovered: t.uncovered });
  }
  return { groups, below, noData };
}

function loadConfig(root) {
  let doc = {};
  const text = read(path.join(root, ".ai", "project.yaml"));
  if (text) {
    try { doc = yaml.parse(text) || {}; } catch (e) { throw new NotMeasured(`.ai/project.yaml inválido: ${e.message}`); }
  }
  const coverage = doc.coverage || {};
  const floors = { ...DEFAULT_FLOORS };
  for (const key of Object.keys(DEFAULT_FLOORS)) {
    const v = (coverage.floors || {})[key];
    if (typeof v === "number") floors[key] = v;
  }
  return {
    floors,
    critical: Array.isArray(coverage.critical) ? coverage.critical.map(String) : DEFAULT_CRITICAL,
    exclude: Array.isArray(coverage.exclude) ? coverage.exclude.map(String) : [],
    roots: doc.roots || {}
  };
}

function limited(items) {
  if (items.length <= MAX_ITEMS) return items;
  return [...items.slice(0, MAX_ITEMS), `... e mais ${items.length - MAX_ITEMS} (ver resumo.json)`];
}

function formatSummary(s) {
  const show = (v) => (v === null ? "nenhum" : `${v}%`);
  const out = [
    `Cobertura [${s.suite}] (${s.stack})`,
    `Testes: ${s.tests.passed} passaram, ${s.tests.failed} falharam, ${s.tests.skipped} ignorados`
  ];
  if (s.tests.failures.length) out.push("Falhas:", ...limited(s.tests.failures.map((f) => `  - ${f}`)));
  if (s.notMeasured) out.push(`Cobertura: não medida (${s.notMeasured})`);
  else {
    for (const [key, label] of [["critical", "crítico"], ["default", "restante"]]) {
      const g = s.groups[key];
      const detail = g.percent === null ? "sem linhas" : `${g.percent}% das linhas (branches: ${show(g.branchPercent)}, informativo)`;
      out.push(`Grupo ${label} (piso ${g.floor}%): ${detail}`);
    }
    if (!s.changedKnown) out.push("Arquivos alterados: desconhecidos (sem repositório git)");
    else if (s.below.length === 0) out.push("Alterados abaixo do piso: nenhum");
    else {
      out.push("Alterados abaixo do piso:", ...limited(s.below.map((b) =>
        `  - ${b.file}: ${b.percent}% (piso ${b.floor}%), linhas sem cobertura: ${b.uncovered.slice(0, 15).join(",")}${b.uncovered.length > 15 ? ",..." : ""}`)));
    }
    if (s.noData.length) out.push("Alterados sem dados de cobertura (informativo):", ...limited(s.noData.map((f) => `  - ${f}`)));
  }
  return out.join("\n");
}

function runCoverage(options, deps = {}) {
  const exec = deps.exec || defaultExec;
  const log = deps.log || console.log;
  const root = path.resolve(options.target || ".");
  const stack = options.stack;
  try {
    if (!CODE_FILE[stack]) throw new NotMeasured("uso: ai-kit coverage <dotnet|react> [--suite <nome>] [--dir <pasta>] [--target <repo>]");
    const suite = options.suite || stack;
    if (!/^[\w-][\w.-]*$/.test(suite)) throw new NotMeasured(`nome de suíte inválido: "${suite}"`);
    const config = loadConfig(root);
    const dir = path.resolve(root, options.dir || config.roots[suite] || ".");
    const issue = collectorIssue(stack, dir, root);
    if (issue) throw new NotMeasured(issue);

    const outDir = path.join(root, ".tmp", "cobertura", suite);
    const rawDir = path.join(outDir, "raw");
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(rawDir, { recursive: true });

    const run = (stack === "dotnet" ? runDotnet : runReact)({ root, dir, rawDir, exec });
    const changed = changedFiles(root);
    const relDir = toPosix(path.relative(root, dir));
    const result = evaluate({ map: run.map, config, changed, stack, relDir });
    const notMeasured = run.reports === 0 || run.map.size === 0 ? "nenhum relatório de cobertura foi gerado" : null;

    let code = EXIT.OK;
    if (run.totals.failed > 0) code = EXIT.FALHOU;
    else if (notMeasured) code = EXIT.NAO_MEDIDA;
    else if (result.below.length) code = EXIT.ABAIXO_DO_PISO;

    const summary = { suite, stack, exit: code, tests: run.totals, notMeasured, changedKnown: changed !== null, ...result };
    const text = formatSummary(summary);
    fs.writeFileSync(path.join(outDir, "resumo.json"), JSON.stringify(summary, null, 2) + "\n");
    fs.writeFileSync(path.join(outDir, "resumo.txt"), text + "\n");
    log(`${text}\nRelatório: .tmp/cobertura/${suite}/resumo.json\n(exit ${code})`);
    return code;
  } catch (e) {
    log(`Cobertura: não medida (${e.message})\n(exit ${EXIT.NAO_MEDIDA})`);
    return EXIT.NAO_MEDIDA;
  }
}

function runCoverageCli(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i].match(/^--(suite|dir|target)$/);
    if (flag) options[flag[1]] = argv[++i];
    else if (!options.stack) options.stack = argv[i];
  }
  process.exitCode = runCoverage(options);
}

module.exports = { runCoverage, runCoverageCli, collectorIssue, globToRegex, EXIT };
