"use strict";

const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { ROOT } = require("./helpers.cjs");
const { parse, parseScalar } = require(path.join(ROOT, "bin", "lib", "yaml.cjs"));

test("yaml: escalares", () => {
  assert.strictEqual(parseScalar("true"), true);
  assert.strictEqual(parseScalar("12"), 12);
  assert.strictEqual(parseScalar('"a: b"'), "a: b");
  assert.strictEqual(parseScalar("'x'"), "x");
});

test("yaml: mapas aninhados e comentários", () => {
  const v = parse("automation:\n  explore: ask   # comentario\n  max_auto_fix: 1\n  resume_on_quota: true\n");
  assert.deepStrictEqual(v, { automation: { explore: "ask", max_auto_fix: 1, resume_on_quota: true } });
});

test("yaml: # dentro de aspas não é comentário", () => {
  assert.deepStrictEqual(parse('commands:\n  build: "echo a # b"\n'), { commands: { build: "echo a # b" } });
});

test("yaml: listas em bloco, inline e lista de mapas", () => {
  const v = parse([
    "stacks: [dotnet, \"react\"]",
    "permissions:",
    "  extra_allow:",
    "    - \"Bash(docker compose up *)\"",
    "reviewers:",
    "  - skill: revisar-ui",
    "    paths: [\"web/**\"]"
  ].join("\n"));
  assert.deepStrictEqual(v.stacks, ["dotnet", "react"]);
  assert.deepStrictEqual(v.permissions.extra_allow, ["Bash(docker compose up *)"]);
  assert.deepStrictEqual(v.reviewers, [{ skill: "revisar-ui", paths: ["web/**"] }]);
});

test("yaml: mapa inline", () => {
  assert.deepStrictEqual(parse("next: { stage: 02-propor, ia: agy }\n").next, { stage: "02-propor", ia: "agy" });
});

test("yaml: documento vazio", () => {
  assert.deepStrictEqual(parse(""), {});
});

test("yaml: indentação inesperada lança erro com linha", () => {
  assert.throws(() => parse("a: 1\n    b: 2\n"), /linha \d+/);
});
