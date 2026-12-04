"use strict";

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { tmpDir, rmDir, runCli, write } = require("./helpers.cjs");

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).replace(/\\/g, "/"));
  }
  return out;
}

test("sync --dry-run não grava nada", () => {
  const dir = tmpDir("dry");
  try {
    const r = runCli(["sync", "--target", dir, "--stacks", "core-only", "--dry-run"]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /DRY-RUN/);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  } finally { rmDir(dir); }
});

test("sync real cria o core, o lock e o template de handoff", () => {
  const dir = tmpDir("sync");
  try {
    const r = runCli(["sync", "--target", dir, "--stacks", "core-only"]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /Resumo sync: [1-9]\d* criado/);
    const files = walk(dir);
    assert.ok(files.some((f) => f.startsWith(".claude/hooks/")), "hooks do Claude");
    assert.ok(files.includes(".claude/settings.json"));
    assert.ok(files.includes(".claude/templates/handoff.md"));
    assert.ok(files.includes(".agent/templates/handoff.md"));
    const lockRel = files.find((f) => /lock/i.test(f));
    assert.ok(lockRel, "arquivo de lock");
    const lock = JSON.parse(fs.readFileSync(path.join(dir, lockRel), "utf8"));
    assert.ok(Object.keys(lock.files).length > 0);
  } finally { rmDir(dir); }
});

test("sync: regra de papel vira ask (aprovável), deny fica só para segredo e ruído", () => {
  const ler = (dir) => JSON.parse(fs.readFileSync(path.join(dir, ".claude", "settings.json"), "utf8")).permissions;
  for (const mode of ["multi-ia", "claude"]) {
    const dir = tmpDir(`perm-${mode}`);
    try {
      const r = runCli(["sync", "--target", dir, "--mode", mode, "--stacks", "core-only"]);
      assert.strictEqual(r.status, 0, r.stderr);
      const p = ler(dir);
      for (const papel of ["Bash(git commit *)", "Bash(ai-kit close *)", "Write(**/openspec/changes/*/design.md)", "Read(openspec/changes/archive/**)"]) {
        assert.ok(!p.deny.includes(papel), `${mode}: ${papel} não pode ser deny`);
      }
      assert.ok(p.deny.includes("Read(**/.env)"), `${mode}: segredo continua deny`);
      assert.ok(p.ask.includes("Read(openspec/changes/archive/**)"));
      assert.strictEqual(p.ask.includes("Bash(ai-kit close *)"), mode === "multi-ia");
      assert.strictEqual(p.ask.includes("Bash(git commit *)"), mode === "multi-ia");
    } finally { rmDir(dir); }
  }
});

test("sync é idempotente: segunda rodada não cria nem atualiza", () => {
  const dir = tmpDir("idem");
  try {
    runCli(["sync", "--target", dir, "--stacks", "core-only"]);
    const r = runCli(["sync", "--target", dir, "--stacks", "core-only"]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /0 criado\(s\), 0 atualizado\(s\)/);
  } finally { rmDir(dir); }
});

test("sync respeita --dry-run depois de sync real (não restaura arquivo apagado)", () => {
  const dir = tmpDir("dry2");
  try {
    runCli(["sync", "--target", dir, "--stacks", "core-only"]);
    const hook = path.join(dir, ".claude", "hooks", "proteger-arquivos.cjs");
    fs.rmSync(hook);
    runCli(["sync", "--target", dir, "--stacks", "core-only", "--dry-run"]);
    assert.ok(!fs.existsSync(hook));
    runCli(["sync", "--target", dir, "--stacks", "core-only"]);
    assert.ok(fs.existsSync(hook));
  } finally { rmDir(dir); }
});

test("sync com modo inválido sai com erro", () => {
  const dir = tmpDir("badmode");
  try {
    const r = runCli(["sync", "--target", dir, "--mode", "xyz"]);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /modo invalido/);
  } finally { rmDir(dir); }
});

test("sync com project.yaml inválido sai com erro", () => {
  const dir = tmpDir("badyaml");
  try {
    write(path.join(dir, ".ai", "project.yaml"), "a: 1\n    b: 2\n");
    const r = runCli(["sync", "--target", dir, "--stacks", "core-only"]);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /project\.yaml/);
  } finally { rmDir(dir); }
});

// Arquivo sem marcador nos primeiros 400 caracteres vira "customizado" no próximo sync e é pulado sem --adopt.
test("todo arquivo gerado pelo sync carrega managed-by: ai-kit no cabeçalho", () => {
  const dir = tmpDir("marker");
  try {
    const stacks = fs.readdirSync(path.join(__dirname, "..", "stacks"), { withFileTypes: true })
      .filter((e) => e.isDirectory()).map((e) => e.name).join(",");
    const r = runCli(["sync", "--target", dir, "--mode", "multi-ia", "--stacks", stacks]);
    assert.strictEqual(r.status, 0, r.stderr);
    const semMarcador = walk(dir)
      .filter((f) => !f.startsWith(".ai/"))
      .filter((f) => {
        const head = fs.readFileSync(path.join(dir, f), "utf8").slice(0, 400);
        return !head.includes("managed-by: ai-kit") && !head.includes('"_managedBy": "ai-kit"');
      });
    assert.deepStrictEqual(semMarcador, []);
  } finally { rmDir(dir); }
});
