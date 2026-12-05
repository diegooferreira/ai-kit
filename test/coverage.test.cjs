"use strict";

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { ROOT, tmpDir, rmDir, runCli, runHook, git, initRepo, write } = require("./helpers.cjs");
const { runCoverage, globToRegex } = require("../bin/lib/coverage.cjs");

function withDir(prefix, fn) {
  const dir = fs.realpathSync.native(tmpDir(prefix));
  try { return fn(dir); } finally { rmDir(dir); }
}

const posix = (p) => p.replace(/\\/g, "/");

function cobertura(root, files) {
  const classes = Object.entries(files).map(([file, hits]) =>
    `<class name="c" filename="${file}"><lines>${hits.map((h, i) => `<line number="${i + 1}" hits="${h}" branch="False"/>`).join("")}</lines></class>`);
  return `<coverage><sources><source>${root}/</source></sources><packages>${classes.join("")}</packages></coverage>`;
}

function trx(passed, failed) {
  const failure = failed
    ? '<UnitTestResult testName="Should_X" outcome="Failed"><Output><ErrorInfo><Message>esperado &lt;1&gt;</Message></ErrorInfo></Output></UnitTestResult>'
    : "";
  const total = passed + failed;
  return `<TestRun><Results>${failure}</Results><Counters total="${total}" executed="${total}" passed="${passed}" failed="${failed}" /></TestRun>`;
}

const SERVICE = "src/App.Services/Calc.cs";
const OTHER = "src/App.Api/Ctrl.cs";

// Dois projetos de teste; cada um cobre metade das linhas.
function dotnetRepo(dir, packages = "coverlet.collector") {
  initRepo(dir);
  for (const name of ["A", "B"]) {
    write(path.join(dir, "tests", `${name}.Tests`, `${name}.Tests.csproj`),
      `<Project><PackageReference Include="Microsoft.NET.Test.Sdk"/><PackageReference Include="${packages}"/></Project>`);
  }
  write(path.join(dir, ".gitignore"), ".tmp/\n");
  write(path.join(dir, SERVICE), "class Calc {}\n");
  write(path.join(dir, OTHER), "class Ctrl {}\n");
}

function fakeDotnet(dir, { service, other, failed = 0, status = failed ? 1 : 0, calls = [] }) {
  return (command, args) => {
    const index = calls.push([command, ...args]) - 1;
    const out = args[args.indexOf("--results-directory") + 1];
    write(path.join(out, "r.trx"), trx(3, index === 0 ? failed : 0));
    write(path.join(out, "g", "coverage.cobertura.xml"),
      cobertura(posix(dir), { [SERVICE]: service[index], [OTHER]: other[index] }));
    return { status: index === 0 ? status : 0, output: "" };
  };
}

function run(dir, exec, options = {}) {
  const lines = [];
  const code = runCoverage({ target: dir, stack: "dotnet", suite: "api", ...options }, { exec, log: (l) => lines.push(l) });
  return { code, out: lines.join("\n") };
}

test("coverage dotnet: une relatórios, agrupa e grava em .tmp/cobertura", () => withDir("cov-ok", (dir) => {
  dotnetRepo(dir);
  const r = run(dir, fakeDotnet(dir, { service: [[1, 0], [0, 1]], other: [[1, 1, 1, 1, 0], [0, 0, 0, 0, 0]] }));
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /Testes: 6 passaram, 0 falharam/);
  assert.match(r.out, /crítico \(piso 100%\): 100%/);
  assert.match(r.out, /restante \(piso 80%\): 80%/);
  assert.match(r.out, /abaixo do piso: nenhum/);
  assert.ok(fs.existsSync(path.join(dir, ".tmp", "cobertura", "api", "resumo.json")));
}));

test("coverage dotnet: alterado abaixo do piso sai com 3; piso configurável zera o achado", () => withDir("cov-floor", (dir) => {
  dotnetRepo(dir);
  const exec = () => fakeDotnet(dir, { service: [[1, 0], [1, 0]], other: [[1], [1]] });
  const r = run(dir, exec());
  assert.strictEqual(r.code, 3, r.out);
  assert.match(r.out, /App\.Services\/Calc\.cs: 50% \(piso 100%\), linhas sem cobertura: 2/);

  write(path.join(dir, ".ai", "project.yaml"), "coverage:\n  floors: { critical: 50, default: 10 }\n");
  assert.strictEqual(run(dir, exec()).code, 0);
}));

test("coverage dotnet: arquivo já commitado na principal não conta como alterado", () => withDir("cov-old", (dir) => {
  dotnetRepo(dir);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  const r = run(dir, fakeDotnet(dir, { service: [[0], [0]], other: [[0], [0]] }));
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /crítico \(piso 100%\): 0%/);
}));

test("coverage dotnet: teste falhando sai com 1 e lista a falha; build quebrado também", () => withDir("cov-fail", (dir) => {
  dotnetRepo(dir);
  const base = { service: [[1], [1]], other: [[1], [1]] };
  const falha = run(dir, fakeDotnet(dir, { ...base, failed: 1 }));
  assert.strictEqual(falha.code, 1, falha.out);
  assert.match(falha.out, /Should_X: esperado <1>/);
  const build = run(dir, fakeDotnet(dir, { ...base, status: 1 }));
  assert.strictEqual(build.code, 1, build.out);
  assert.match(build.out, /dotnet test saiu com 1/);
}));

test("coverage dotnet: coverlet.msbuild desliga o threshold do projeto", () => withDir("cov-msbuild", (dir) => {
  dotnetRepo(dir, "coverlet.msbuild");
  const calls = [];
  run(dir, fakeDotnet(dir, { service: [[1], [1]], other: [[1], [1]], calls }));
  assert.ok(calls[0].includes("/p:Threshold=0"));
  assert.ok(calls[0].includes("/p:CollectCoverage=true"));
}));

test("coverage: sem coletor sai com 2 sem executar nada", () => withDir("cov-none", (dir) => {
  dotnetRepo(dir, "xunit");
  const r = run(dir, () => assert.fail("não deveria executar"));
  assert.strictEqual(r.code, 2);
  assert.match(r.out, /não medida .*coverlet/);
  const cli = runCli(["coverage", "react", "--target", dir]);
  assert.strictEqual(cli.status, 2, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /vitest não instalado/);
}));

test("coverage react: lê o JSON do vitest e ignora saída por threshold", () => withDir("cov-react", (dir) => {
  initRepo(dir);
  const web = path.join(dir, "web");
  write(path.join(web, "node_modules", "vitest", "package.json"), JSON.stringify({ bin: { vitest: "vitest.mjs" } }));
  write(path.join(web, "node_modules", "@vitest", "coverage-v8", "package.json"), "{}");
  write(path.join(web, "src", "services", "api.ts"), "export const a = 1;\n");
  write(path.join(dir, ".gitignore"), ".tmp/\nnode_modules/\n");
  const exec = (command, args) => {
    const value = (flag) => args.find((a) => a.startsWith(flag)).slice(flag.length);
    write(value("--outputFile="), JSON.stringify({ numPassedTests: 4, numFailedTests: 0, testResults: [] }));
    const file = path.join(web, "src", "services", "api.ts");
    write(path.join(value("--coverage.reportsDirectory="), "coverage-final.json"), JSON.stringify({
      [file]: { path: file, statementMap: { 0: { start: { line: 1 } }, 1: { start: { line: 2 } } }, s: { 0: 1, 1: 0 }, b: {} }
    }));
    return { status: 1, output: "ERROR: Coverage for lines (50%) does not meet global threshold (90%)" };
  };
  const r = run(dir, exec, { stack: "react", suite: "web", dir: "web" });
  assert.strictEqual(r.code, 3, r.out);
  assert.match(r.out, /Testes: 4 passaram, 0 falharam/);
  assert.match(r.out, /web\/src\/services\/api\.ts: 50%/);
}));

test("coverage: globs aceitam pasta com prefixo de projeto e ignoram caixa", () => {
  const re = globToRegex("**/*Services/**");
  assert.ok(re.test("src/App.Services/Calc.cs"));
  assert.ok(re.test("web/src/services/api.ts"));
  assert.ok(!re.test("src/App.Api/ServicesController.cs"));
});

// --- Contrato, permissões, hook, doctor e migração -------------------------------------------

function project(dir, commands, stacks = "dotnet") {
  write(path.join(dir, ".ai", "project.yaml"), `ai:\n  mode: claude\nstacks: [${stacks}]\ncommands:\n${commands}`);
}

const settings = (dir) => JSON.parse(fs.readFileSync(path.join(dir, ".claude", "settings.json"), "utf8")).permissions;

test("sync: allow derivado de commands.coverage, sem mudar o deny", () => withDir("cov-allow", (dir) => {
  project(dir, "  build: \"\"\n");
  runCli(["sync", "--target", dir]);
  const before = settings(dir);

  project(dir, [
    "  coverage:",
    "    api: \"ai-kit coverage dotnet --suite api\"",
    "    own: \"node scripts/testes-cobertura.cjs\"",
    "    fora: \"node ../fora.cjs\"",
    "    inline: \"node -e process.exit()\"",
    ""
  ].join("\n"));
  const r = runCli(["sync", "--target", dir]);
  const after = settings(dir);
  assert.deepStrictEqual(after.deny, before.deny);
  assert.ok(after.allow.includes("Bash(ai-kit coverage dotnet --suite api)"));
  assert.ok(after.allow.includes("Bash(node scripts/testes-cobertura.cjs)"));
  assert.ok(!after.allow.includes("Bash(node scripts/testes-cobertura.cjs *)"));
  assert.ok(!after.allow.some((a) => a.includes("fora.cjs") || a.includes("node -e")));
  assert.match(r.stdout, /commands\.coverage\.fora fora do allow/);
}));

test("hook: comando de cobertura não é filtrado; npm test continua sendo", () => withDir("cov-hook", (dir) => {
  project(dir, "  test: \"npm test\"\n  coverage:\n    web: \"npm run test:coverage\"\n");
  write(path.join(dir, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(npm *)"] } }));
  const hook = (command) => runHook("filtrar-saida-testes.cjs",
    { tool_name: "Bash", tool_input: { command } },
    { CLAUDE_PROJECT_DIR: dir, USERPROFILE: dir, HOME: dir }).stdout;
  assert.strictEqual(hook("npm run test:coverage"), "{}");
  assert.strictEqual(hook("cd web && npm run test:coverage"), "{}");
  assert.match(hook("npm test"), /updatedInput/);
}));

test("doctor: avisa comando ausente, coletor ausente e deny que impede passo", () => withDir("cov-doctor", (dir) => {
  initRepo(dir);
  project(dir, "  suites:\n    api: \"dotnet test\"\n");
  runCli(["sync", "--target", dir]);
  assert.match(runCli(["doctor", "--target", dir]).stdout, /commands\.coverage ausente.*ai-kit coverage dotnet/);

  project(dir, "  coverage:\n    api: \"ai-kit coverage dotnet --suite api\"\n");
  write(path.join(dir, "bin", "cli.js"), "1;\n");
  git(dir, "add", "-A");
  write(path.join(dir, ".claude", "settings.local.json"), JSON.stringify({ permissions: { deny: ["Bash(openspec validate *)"] } }));
  const out = runCli(["doctor", "--target", dir]).stdout;
  assert.match(out, /coletor de cobertura indisponível/);
  assert.match(out, /"ai-kit coverage dotnet --suite api" não está em permissions\.allow/);
  assert.match(out, /openspec validate x --strict" é impedido pelo deny/);
  assert.match(out, /Read\(\*\*\/bin\/\*\*\) esconde 1 arquivo/);
}));

test("doctor: projeto sincronizado não acusa passo impedido", () => withDir("cov-clean", (dir) => {
  project(dir, "  build: \"dotnet build\"\n", "dotnet, react");
  runCli(["sync", "--target", dir]);
  assert.match(runCli(["doctor", "--target", dir]).stdout, /Permissoes: passos exigidos pelas skills estao liberados/);
}));

test("sync: migra script próprio preservando comentários, uma vez só", () => withDir("cov-mig", (dir) => {
  project(dir, "  build: \"dotnet build\"  # manter\n");
  write(path.join(dir, "scripts", "testes-cobertura.cjs"), "// próprio\n");
  const file = path.join(dir, ".ai", "project.yaml");
  const original = fs.readFileSync(file, "utf8");

  assert.match(runCli(["sync", "--target", dir, "--dry-run"]).stdout, /MIGRADO/);
  assert.strictEqual(fs.readFileSync(file, "utf8"), original);

  runCli(["sync", "--target", dir]);
  const migrated = fs.readFileSync(file, "utf8");
  assert.match(migrated, /coverage:\n    all: "node scripts\/testes-cobertura\.cjs"/);
  assert.match(migrated, /# manter/);
  assert.ok(settings(dir).allow.includes("Bash(node scripts/testes-cobertura.cjs)"));
  assert.doesNotMatch(runCli(["sync", "--target", dir]).stdout, /MIGRADO/);
}));

test("sync: não sobrescreve commands.coverage existente", () => withDir("cov-keep", (dir) => {
  project(dir, "  coverage:\n    api: \"ai-kit coverage dotnet\"\n");
  write(path.join(dir, "scripts", "testes-cobertura.cjs"), "// próprio\n");
  const file = path.join(dir, ".ai", "project.yaml");
  const original = fs.readFileSync(file, "utf8");
  runCli(["sync", "--target", dir]);
  assert.strictEqual(fs.readFileSync(file, "utf8"), original);
}));

test("template de project.yaml migra sobre o coverage vazio", () => withDir("cov-tpl", (dir) => {
  write(path.join(dir, ".ai", "project.yaml"), fs.readFileSync(path.join(ROOT, "templates", "project.yaml"), "utf8")
    .replace("{{name}}", "x").replace("{{mode}}", "claude").replace("{{stacks}}", "  - dotnet").replace(/\{\{\w+\}\}/g, ""));
  write(path.join(dir, "scripts", "testes-cobertura.cjs"), "// próprio\n");
  runCli(["sync", "--target", dir]);
  assert.match(fs.readFileSync(path.join(dir, ".ai", "project.yaml"), "utf8"), /all: "node scripts\/testes-cobertura\.cjs"/);
}));
