"use strict";

const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { ROOT, tmpDir, rmDir, initRepo, write, git, runCli } = require("./helpers.cjs");
const { collectTelemetry, parseAddedRuns, lintDiff } = require(path.join(ROOT, "bin", "lib", "telemetry.cjs"));

function repo(fn) {
  const dir = tmpDir("tel");
  try {
    initRepo(dir);
    fn(dir);
  } finally { rmDir(dir); }
}

test("telemetria: diretório fora de git", () => {
  const dir = tmpDir("nogit");
  try {
    assert.strictEqual(collectTelemetry(dir).isGit, false);
  } finally { rmDir(dir); }
});

test("telemetria: arquivo novo entra em dirtyFiles e no diffHash", () => {
  repo((dir) => {
    const before = collectTelemetry(dir);
    assert.strictEqual(before.dirtyCount, 0);
    write(path.join(dir, "src", "novo.js"), "const a = 1;\n");
    const after = collectTelemetry(dir);
    assert.deepStrictEqual(after.dirtyFiles, ["src/novo.js"]);
    assert.notStrictEqual(after.diffHash, before.diffHash);
    assert.match(after.diffStat, /novo\.js/);
  });
});

test("telemetria: não altera o índice real do usuário", () => {
  repo((dir) => {
    write(path.join(dir, "novo.js"), "x\n");
    collectTelemetry(dir);
    assert.match(git(dir, "status", "--porcelain"), /^\?\? novo\.js/m);
  });
});

test("telemetria: skip em teste gera alerta de integridade", () => {
  repo((dir) => {
    write(path.join(dir, "test", "a.test.js"), "it.skip('x', () => {});\n");
    const t = collectTelemetry(dir);
    assert.strictEqual(t.testIntegrity.ok, false);
    assert.ok(t.testIntegrity.alerts.some((a) => /skip\/only/.test(a)));
  });
});

test("telemetria: teste com assertions e sem skip está ok", () => {
  repo((dir) => {
    write(path.join(dir, "test", "a.test.js"), "expect(1).toBe(1);\n");
    const t = collectTelemetry(dir);
    assert.strictEqual(t.testIntegrity.ok, true);
    assert.strictEqual(t.testIntegrity.addedAssertions, 1);
  });
});

test("telemetria: openspec/changes e .tmp ficam fora do diff e dos dirty files", () => {
  repo((dir) => {
    write(path.join(dir, "openspec", "changes", "foo", "proposal.md"), "x\n");
    write(path.join(dir, ".tmp", "log.txt"), "x\n");
    const t = collectTelemetry(dir);
    assert.deepStrictEqual(t.dirtyFiles, []);
    assert.doesNotMatch(t.diffStat, /openspec|\.tmp/);
  });
});

test("telemetria: .tmp/ no .gitignore não quebra a coleta", () => {
  repo((dir) => {
    write(path.join(dir, ".gitignore"), ".tmp/\n");
    write(path.join(dir, ".tmp", "logs", "saida.log"), "x\n");
    write(path.join(dir, "novo.txt"), "x\n");
    const t = collectTelemetry(dir);
    assert.ok(t.dirtyFiles.includes("novo.txt"));
    assert.doesNotMatch(t.diffStat, /\.tmp/);
  });
});

test("telemetria: Markdown fica fora do diffHash (docs após homologação não quebram o gate)", () => {
  repo((dir) => {
    write(path.join(dir, "src", "a.js"), "const a = 1;\n");
    const antes = collectTelemetry(dir);
    write(path.join(dir, "docs", "plano.md"), "# Plano\n- fatia concluída\n");
    write(path.join(dir, "README.md"), "# t\natualizado\n");
    const depois = collectTelemetry(dir);
    assert.strictEqual(depois.diffHash, antes.diffHash);
    assert.notStrictEqual(depois.diffHashLegacy, antes.diffHashLegacy);
    assert.match(depois.diffStat, /plano\.md/);
  });
});

test("telemetria: paths sensíveis escalam o risco", () => {
  repo((dir) => {
    write(path.join(dir, "src", "migrations", "001.sql"), "select 1;\n");
    const t = collectTelemetry(dir);
    assert.deepStrictEqual(t.sensitiveTouched, ["src/migrations/001.sql"]);
    assert.match(t.riskEscalation, /HIGH/);
  });
});

test("lint-diff: parseAddedRuns devolve arquivo, linha e texto", () => {
  const diff = [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1,2 +5,3 @@",
    " ctx",
    "+um",
    "+dois",
    " ctx2"
  ].join("\n");
  assert.deepStrictEqual(parseAddedRuns(diff), [{ file: "a.ts", firstLine: 6, text: "um\ndois" }]);
});

test("lint-diff: acha violação em arquivo novo e ignora openspec/changes", () => {
  repo((dir) => {
    write(path.join(dir, "src", "a.ts"), "const x: any = 1;\n");
    write(path.join(dir, "openspec", "changes", "foo", "x.ts"), "const y: any = 1;\n");
    const findings = lintDiff(dir, ROOT);
    assert.strictEqual(findings.length, 1);
    assert.strictEqual(findings[0].arquivo, "src/a.ts");
    assert.strictEqual(findings[0].nivel, "block");
  });
});

test("lint-diff CLI: exit 1 com block, exit 0 sem achados e --json", () => {
  repo((dir) => {
    const limpo = runCli(["lint-diff", "--target", dir]);
    assert.strictEqual(limpo.status, 0);
    write(path.join(dir, "src", "a.ts"), "const x: any = 1;\n");
    const r = runCli(["lint-diff", "--target", dir, "--json"]);
    assert.strictEqual(r.status, 1);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.findings[0].arquivo, "src/a.ts");
  });
});

test("lint-diff: guardrails.ternary warn não bloqueia", () => {
  repo((dir) => {
    write(path.join(dir, ".ai", "project.yaml"), "guardrails:\n  ternary: warn\n");
    write(path.join(dir, "src", "a.ts"), "const x = a ? 1 : 2;\n");
    const r = runCli(["lint-diff", "--target", dir, "--json"]);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(JSON.parse(r.stdout).findings[0].nivel, "warn");
  });
});
