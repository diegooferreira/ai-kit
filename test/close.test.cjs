"use strict";

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { ROOT, tmpDir, rmDir, initRepo, write, git } = require("./helpers.cjs");
const { collectTelemetry } = require(path.join(ROOT, "bin", "lib", "telemetry.cjs"));
const { runClose, runStart, CloseError } = require(path.join(ROOT, "bin", "lib", "close.cjs"));
const { parseProjectYaml } = require(path.join(ROOT, "bin", "ai-kit.cjs"));

const CHANGE = "2026-12-03-exemplo";
const deps = { parseProjectYaml };

function branchAtual(dir) {
  return git(dir, "rev-parse", "--abbrev-ref", "HEAD").trim();
}

// Repo na main com código da change sem commit e change homologada (Diff_Hash do estado atual).
function repoHomologado(fn) {
  const dir = tmpDir("close");
  try {
    initRepo(dir);
    git(dir, "branch", "-M", "main");
    write(path.join(dir, "src", "a.js"), "const a = 1;\n");
    const changeDir = path.join(dir, "openspec", "changes", CHANGE);
    write(path.join(changeDir, "proposal.md"), "# Exemplo\n");
    write(path.join(changeDir, "tasks.md"), "## 1. Bloco\n- [x] feito\n");
    write(path.join(changeDir, "handoff.md"), "---\nstatus: HOMOLOGADO\n---\n");
    const hash = collectTelemetry(dir).diffHash;
    write(path.join(changeDir, "entrega.md"), `# Entrega\nStatus: pronta para arquivar\nDiff_Hash: ${hash}\n`);
    fn(dir, changeDir, hash);
  } finally { rmDir(dir); }
}

function fechar(dir, extra) {
  return runClose(CHANGE, { target: dir, hasOpenspec: false, ...extra }, deps);
}

test("start: cria feat/<change> a partir da main e é idempotente", () => {
  const dir = tmpDir("start");
  try {
    initRepo(dir);
    git(dir, "branch", "-M", "main");
    assert.deepStrictEqual(runStart(CHANGE, { target: dir }), { branch: `feat/${CHANGE}`, created: true });
    assert.strictEqual(branchAtual(dir), `feat/${CHANGE}`);
    assert.strictEqual(runStart(CHANGE, { target: dir }).created, false);
    git(dir, "switch", "main");
    assert.deepStrictEqual(runStart(CHANGE, { target: dir }), { branch: `feat/${CHANGE}`, created: false });
  } finally { rmDir(dir); }
});

test("close: trabalho direto na main vai para feat/<change> e é integrado", () => {
  repoHomologado((dir) => {
    const r = fechar(dir);
    assert.strictEqual(branchAtual(dir), "main");
    assert.strictEqual(r.branchDel, "apagada");
    assert.match(git(dir, "log", "--oneline", "-3"), /merge: \[2026-12-03-exemplo\]/);
    assert.strictEqual(git(dir, "status", "--porcelain"), "");
  });
});

test("close: docs .md sincronizados após a homologação não quebram o gate 2", () => {
  repoHomologado((dir) => {
    write(path.join(dir, "docs", "plano.md"), "# Plano\n- Concluída\n");
    fechar(dir);
    assert.ok(git(dir, "ls-files").includes("docs/plano.md"));
  });
});

test("close: Diff_Hash legado (v2.3.0, com .md) continua aceito", () => {
  repoHomologado((dir, changeDir) => {
    write(path.join(dir, "docs", "plano.md"), "# Plano\n");
    const legado = collectTelemetry(dir).diffHashLegacy;
    const entrega = path.join(changeDir, "entrega.md");
    fs.writeFileSync(entrega, fs.readFileSync(entrega, "utf8").replace(/Diff_Hash: \w+/, `Diff_Hash: ${legado}`));
    fechar(dir);
  });
});

test("close: código alterado após homologação barra; --aceitar-diff registra o aceite e fecha", () => {
  repoHomologado((dir, changeDir, hash) => {
    write(path.join(dir, "src", "a.js"), "const a = 2;\n");
    assert.throws(() => fechar(dir), (e) => e instanceof CloseError && /Gate 2.*--aceitar-diff/s.test(e.message));
    assert.strictEqual(branchAtual(dir), "main");

    fechar(dir, { aceitarDiff: "ajuste de constante pedido pelo usuário" });
    const entrega = git(dir, "show", `HEAD:openspec/changes/${CHANGE}/entrega.md`);
    assert.doesNotMatch(entrega, new RegExp(`Diff_Hash: ${hash}`));
    assert.match(entrega, /## Aceites humanos\n- \d{4}-\d{2}-\d{2}: aceite humano .*ajuste de constante/);
  });
});

test("close: AGUARDANDO_HUMANO barra; --homologacao-humana (PC, sem worker) registra e fecha", () => {
  repoHomologado((dir, changeDir) => {
    write(path.join(changeDir, "handoff.md"), "---\nstage: 05-homologar\nstatus: AGUARDANDO_HUMANO\ngate: human\n---\n## Histórico (append-only, 1 linha por etapa)\n- 05-homologar IA ok\n");
    assert.throws(() => fechar(dir), (e) => e instanceof CloseError && /Gate 4.*--homologacao-humana/s.test(e.message));
    assert.strictEqual(branchAtual(dir), "main");

    fechar(dir, { homologacaoHumana: "tela de login conferida" });
    const handoff = git(dir, "show", `HEAD:openspec/changes/${CHANGE}/handoff.md`);
    assert.match(handoff, /^status: HOMOLOGADO$/m);
    assert.match(handoff, /^gate: none$/m);
    assert.match(handoff, /- 05-homologar IA ok\n- \d{4}-\d{2}-\d{2}: homologacao humana validada no PC: tela de login conferida/);
    const entrega = git(dir, "show", `HEAD:openspec/changes/${CHANGE}/entrega.md`);
    assert.match(entrega, /## Aceites humanos\n- .*homologacao humana validada no PC: tela de login/);
  });
});

test("close: main sem alterações continua recusando (nada a integrar)", () => {
  const dir = tmpDir("close-vazio");
  try {
    initRepo(dir);
    write(path.join(dir, "openspec", "changes", CHANGE, "tasks.md"), "- [x] a\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "c");
    assert.throws(() => fechar(dir), /nada a integrar/);
  } finally { rmDir(dir); }
});

// Simula o que o openspec archive faz com a pasta da change.
function arquivar(dir, changeDir) {
  const destino = path.join(dir, "openspec", "changes", "archive", CHANGE);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.renameSync(changeDir, destino);
}

function hook(dir, nome) {
  const file = path.join(dir, ".git", "hooks", nome);
  write(file, "#!/bin/sh\nexit 1\n");
  fs.chmodSync(file, 0o755);
  return file;
}

test("close: .tmp/ no .gitignore com arquivo dentro não derruba o add", () => {
  repoHomologado((dir) => {
    write(path.join(dir, ".git", "info", "exclude"), ".tmp/\n");
    write(path.join(dir, ".tmp", "log.txt"), "x\n");
    fechar(dir);
    assert.doesNotMatch(git(dir, "ls-files"), /\.tmp/);
  });
});

test("close: .tmp/ e .worktrees/ fora do .gitignore ficam fora do commit", () => {
  repoHomologado((dir, changeDir) => {
    write(path.join(dir, ".tmp", "log.txt"), "x\n");
    write(path.join(dir, ".worktrees", "w.txt"), "x\n");
    const entrega = path.join(changeDir, "entrega.md");
    const hash = collectTelemetry(dir).diffHash;
    fs.writeFileSync(entrega, fs.readFileSync(entrega, "utf8").replace(/Diff_Hash: \w+/, `Diff_Hash: ${hash}`));
    fechar(dir);
    assert.doesNotMatch(git(dir, "ls-files"), /\.tmp|\.worktrees/);
  });
});

test("close: após ai-kit start (sem worktree) integra na main", () => {
  repoHomologado((dir) => {
    runStart(CHANGE, { target: dir });
    assert.strictEqual(fechar(dir).branchDel, "apagada");
    assert.strictEqual(branchAtual(dir), "main");
  });
});

for (const nome of ["pre-commit", "pre-merge-commit"]) {
  test(`close: falha em ${nome} após o archive informa o passo; segunda execução retoma`, () => {
    repoHomologado((dir, changeDir) => {
      arquivar(dir, changeDir);
      const file = hook(dir, nome);
      const passo = nome === "pre-commit" ? "commit" : "merge";
      assert.throws(() => fechar(dir), (e) => e instanceof CloseError && e.message.includes(passo));
      fs.rmSync(file);
      if (nome === "pre-merge-commit") {
        // o merge foi abortado já na main; a retomada parte da branch da change
        git(dir, "switch", `feat/${CHANGE}`);
      }
      assert.strictEqual(fechar(dir).branchDel, "apagada");
      assert.strictEqual(branchAtual(dir), "main");
      assert.strictEqual(git(dir, "status", "--porcelain"), "");
      assert.ok(git(dir, "ls-files").includes(`openspec/changes/archive/${CHANGE}/entrega.md`));
    });
  });
}

test("close: retomada ainda barra código alterado após a homologação", () => {
  repoHomologado((dir, changeDir) => {
    arquivar(dir, changeDir);
    write(path.join(dir, "src", "a.js"), "const a = 2;\n");
    assert.throws(() => fechar(dir), /Gate 2/);
  });
});
