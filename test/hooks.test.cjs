"use strict";

const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { tmpDir, rmDir, runHook, write } = require("./helpers.cjs");

function decision(res) {
  return JSON.parse(res.stdout).hookSpecificOutput;
}

test("proteger-arquivos: bloqueia Write em .env", () => {
  const r = runHook("proteger-arquivos.cjs", { tool_name: "Write", tool_input: { file_path: "/x/.env", content: "A=1" } });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(decision(r).permissionDecision, "deny");
});

test("proteger-arquivos: permite .env.example", () => {
  const r = runHook("proteger-arquivos.cjs", { tool_name: "Write", tool_input: { file_path: "/x/.env.example", content: "A=" } });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, "");
});

test("proteger-arquivos: bloqueia Bash que referencia .env", () => {
  const r = runHook("proteger-arquivos.cjs", { tool_name: "Bash", tool_input: { command: "cat .env" } });
  assert.strictEqual(decision(r).permissionDecision, "deny");
});

test("proteger-arquivos: redirecionamento para proposal.md pede aprovação (ask, não deny)", () => {
  const r = runHook("proteger-arquivos.cjs", {
    tool_name: "Bash",
    tool_input: { command: "echo x > openspec/changes/foo/proposal.md" }
  });
  assert.strictEqual(decision(r).permissionDecision, "ask");
});

test("proteger-arquivos: arquivo managed-by em projeto destino pede aprovação (ask)", () => {
  const dir = tmpDir("managed");
  try {
    const f = path.join(dir, "regra.md");
    write(f, "<!-- managed-by: ai-kit -->\nx\n");
    const r = runHook("proteger-arquivos.cjs",
      { tool_name: "Edit", tool_input: { file_path: f, old_string: "x", new_string: "y" } },
      { CLAUDE_PROJECT_DIR: dir });
    assert.strictEqual(decision(r).permissionDecision, "ask");
    assert.match(decision(r).permissionDecisionReason, /ai-kit sync/);
  } finally { rmDir(dir); }
});

test("proteger-arquivos: permite artefato de change que herdou managed-by do template", () => {
  const dir = tmpDir("managed-change");
  try {
    for (const nome of ["handoff.md", "entrega.md"]) {
      const f = path.join(dir, "openspec", "changes", "foo", nome);
      write(f, "---\n# managed-by: ai-kit\n---\nx\n");
      const r = runHook("proteger-arquivos.cjs",
        { tool_name: "Edit", tool_input: { file_path: f, old_string: "x", new_string: "y" } },
        { CLAUDE_PROJECT_DIR: dir });
      assert.strictEqual(r.stdout, "", nome);
    }
  } finally { rmDir(dir); }
});

test("proteger-arquivos: exige paths: em rules/dominio", () => {
  const r = runHook("proteger-arquivos.cjs", {
    tool_name: "Write",
    tool_input: { file_path: "/p/.claude/rules/dominio/a.md", content: "sem frontmatter" }
  });
  assert.strictEqual(decision(r).permissionDecision, "deny");
  const ok = runHook("proteger-arquivos.cjs", {
    tool_name: "Write",
    tool_input: { file_path: "/p/.claude/rules/dominio/a.md", content: "---\npaths:\n  - a\n---\nx" }
  });
  assert.strictEqual(ok.stdout, "");
});

test("proteger-arquivos: stdin vazio ou inválido não falha", () => {
  assert.strictEqual(runHook("proteger-arquivos.cjs", "").status, 0);
  assert.strictEqual(runHook("proteger-arquivos.cjs", "{nao json").status, 0);
});

test("verificar-regras: ternário bloqueia com exit 2", () => {
  const dir = tmpDir("vr-none");
  try {
    const r = runHook("verificar-regras.cjs", {
      tool_name: "Write",
      tool_input: { file_path: "/p/src/a.ts", content: "const x = a ? 1 : 2;\n" }
    }, { CLAUDE_PROJECT_DIR: dir });
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /ternário/);
  } finally { rmDir(dir); }
});

test("verificar-regras: guardrails.ternary warn não bloqueia; off silencia", () => {
  for (const [mode, expectStderr] of [["warn", true], ["off", false]]) {
    const dir = tmpDir("vr-" + mode);
    try {
      write(path.join(dir, ".ai", "project.yaml"), `guardrails:\n  ternary: ${mode}\n`);
      const r = runHook("verificar-regras.cjs", {
        tool_name: "Write",
        tool_input: { file_path: "/p/src/a.ts", content: "const x = a ? 1 : 2;\n" }
      }, { CLAUDE_PROJECT_DIR: dir });
      assert.strictEqual(r.status, 0, mode);
      assert.strictEqual(r.stderr.length > 0, expectStderr, mode);
    } finally { rmDir(dir); }
  }
});

test("verificar-regras: código limpo passa; any, skip e supressão bloqueiam", () => {
  const clean = runHook("verificar-regras.cjs", {
    tool_name: "Write", tool_input: { file_path: "/p/src/a.ts", content: "const x: number = 1;\n" }
  });
  assert.strictEqual(clean.status, 0);
  const cases = [
    ["/p/src/a.ts", "const x: any = 1;\n"],
    ["/p/src/a.test.ts", "it.skip('x', () => {});\n"],
    ["/p/src/a.ts", "// @ts-ignore\nfoo();\n"]
  ];
  for (const [file, content] of cases) {
    const r = runHook("verificar-regras.cjs", { tool_name: "Write", tool_input: { file_path: file, content } });
    assert.strictEqual(r.status, 2, content);
  }
});

test("verificar-regras: Edit que reduz assertions em teste bloqueia", () => {
  const r = runHook("verificar-regras.cjs", {
    tool_name: "Edit",
    tool_input: {
      file_path: "/p/test/a.test.ts",
      old_string: "expect(a).toBe(1);\nexpect(b).toBe(2);",
      new_string: "const z = 1;"
    }
  });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /assertions/);
});

test("verificar-regras: arquivos ignorados e stdin vazio passam", () => {
  const r = runHook("verificar-regras.cjs", {
    tool_name: "Write", tool_input: { file_path: "/p/node_modules/a.ts", content: "const x: any = 1;\n" }
  });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(runHook("verificar-regras.cjs", "").status, 0);
});

test("filtrar-saida-testes: sem allow correspondente não reescreve", () => {
  const dir = tmpDir("fst");
  try {
    const r = runHook("filtrar-saida-testes.cjs",
      { tool_name: "Bash", tool_input: { command: "npm test" } },
      { CLAUDE_PROJECT_DIR: dir, USERPROFILE: dir, HOME: dir });
    assert.strictEqual(r.stdout, "{}");
  } finally { rmDir(dir); }
});

test("filtrar-saida-testes: comando em permissions.allow é reescrito", () => {
  const dir = tmpDir("fst-allow");
  try {
    write(path.join(dir, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(npm test)"] } }));
    const r = runHook("filtrar-saida-testes.cjs",
      { tool_name: "Bash", tool_input: { command: "npm test" } },
      { CLAUDE_PROJECT_DIR: dir, USERPROFILE: dir, HOME: dir });
    const out = decision(r);
    assert.strictEqual(out.permissionDecision, "allow");
    assert.match(out.updatedInput.command, /grep -E/);
  } finally { rmDir(dir); }
});

test("filtrar-saida-testes: deny e metacaracteres impedem a reescrita", () => {
  const dir = tmpDir("fst-deny");
  try {
    write(path.join(dir, ".claude", "settings.json"),
      JSON.stringify({ permissions: { allow: ["Bash(npm test)", "Bash(npm run build)"], deny: ["Bash(npm run build)"] } }));
    const env = { CLAUDE_PROJECT_DIR: dir, USERPROFILE: dir, HOME: dir };
    assert.strictEqual(runHook("filtrar-saida-testes.cjs", { tool_name: "Bash", tool_input: { command: "npm run build" } }, env).stdout, "{}");
    assert.strictEqual(runHook("filtrar-saida-testes.cjs", { tool_name: "Bash", tool_input: { command: "npm test | cat" } }, env).stdout, "{}");
  } finally { rmDir(dir); }
});

test("worker-bridge: sem worker nem runtime file retorna {}", () => {
  const dir = tmpDir("wb");
  try {
    const r = runHook("worker-bridge.cjs",
      { hook_event_name: "Stop" },
      { AI_KIT_WORKER_URL: "", USERPROFILE: dir, HOME: dir, TMPDIR: dir, TEMP: dir, TMP: dir });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, "{}");
  } finally { rmDir(dir); }
});

test("worker-bridge: PermissionRequest com worker inacessível nega (fail-closed)", () => {
  const r = runHook("worker-bridge.cjs",
    { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "ls" } },
    { AI_KIT_WORKER_URL: "http://127.0.0.1:1", AI_KIT_WORKER_TOKEN: "t" });
  assert.strictEqual(decision(r).decision.behavior, "deny");
});

test("worker-bridge: evento comum com worker inacessível retorna {}", () => {
  const r = runHook("worker-bridge.cjs",
    { hook_event_name: "Stop" },
    { AI_KIT_WORKER_URL: "http://127.0.0.1:1", AI_KIT_WORKER_TOKEN: "t" });
  assert.strictEqual(r.stdout, "{}");
});

test("filtrar-saida-testes: caminho do log é absoluto, sem depender de $CLAUDE_PROJECT_DIR no shell", () => {
  const dir = tmpDir("fst-log");
  try {
    write(path.join(dir, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(npm test)"] } }));
    const r = runHook("filtrar-saida-testes.cjs",
      { tool_name: "Bash", tool_input: { command: "npm test" } },
      { CLAUDE_PROJECT_DIR: dir, USERPROFILE: dir, HOME: dir });
    const cmd = decision(r).updatedInput.command;
    assert.doesNotMatch(cmd, /\$CLAUDE_PROJECT_DIR/);
    assert.ok(cmd.includes(dir.replace(/\\/g, "/") + "/.tmp/logs"));
  } finally { rmDir(dir); }
});
