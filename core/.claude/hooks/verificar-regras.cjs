#!/usr/bin/env node
// managed-by: ai-kit
// Hook PostToolUse (Write|Edit|MultiEdit): confere regras mecânicas e travas anti-vibe-coding nas linhas novas.
// Saída 0 = nada a apontar (ou só avisos). Saída 2 = stderr volta para o Claude como aviso para correção imediata.
"use strict";

const fs = require("fs");
const path = require("path");
const { inspect } = require("./regras-mecanicas.cjs");

main();

function main() {
  try {
    const raw = fs.readFileSync(0, "utf8");
    if (!raw.trim()) process.exit(0);
    const payload = JSON.parse(raw);
    const ternary = readTernaryMode();
    const findings = collectSnippets(payload).flatMap((snippet) => {
      const firstLine = findFirstLineNumber(snippet.filePath, snippet.newText);
      return inspect(snippet.filePath, snippet.newText, snippet.oldText, { ternary, firstLine })
        .map((f) => ({ ...f, filePath: snippet.filePath }));
    });
    if (findings.length === 0) process.exit(0);
    reportFindings(findings);
    process.exit(findings.some((f) => f.nivel === "block") ? 2 : 0);
  } catch (_) {
    process.exit(0);
  }
}

function collectSnippets(payload) {
  const input = payload.tool_input || {};
  if (payload.tool_name === "Write") {
    return [{ filePath: input.file_path, newText: input.content, oldText: "" }];
  }
  if (payload.tool_name === "Edit") {
    return [{ filePath: input.file_path, newText: input.new_string, oldText: input.old_string }];
  }
  if (payload.tool_name === "MultiEdit") {
    const edits = input.edits || [];
    return edits.map((edit) => ({
      filePath: edit.file_path || input.file_path,
      newText: edit.new_string,
      oldText: edit.old_string
    }));
  }
  return [];
}

// guardrails.ternary em .ai/project.yaml (block|warn|off); regex mínima, sem parser YAML.
function readTernaryMode() {
  try {
    const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const yaml = fs.readFileSync(path.join(root, ".ai", "project.yaml"), "utf8");
    const section = yaml.match(/^guardrails:[ \t]*(?:#.*)?\r?\n((?:[ \t]+.*(?:\r?\n|$)|[ \t]*(?:\r?\n|$))*)/m);
    if (!section) return "block";
    const value = section[1].match(/^[ \t]+ternary:[ \t]*["']?(block|warn|off)["']?/m);
    return value ? value[1] : "block";
  } catch (_) {
    return "block";
  }
}

function findFirstLineNumber(filePath, newText) {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const offset = content.indexOf(newText);
    if (offset < 0) return 1;
    return content.slice(0, offset).split("\n").length;
  } catch (_) {
    return 1;
  }
}

function reportFindings(findings) {
  const blocking = findings.some((f) => f.nivel === "block");
  const header = (blocking
    ? "Regras mecânicas/anti-vibe-coding violadas no código recém-escrito (detalhes em .claude/rules/geral e stacks).\nCorrija agora. Se for falso positivo justificado, siga e explique na resposta.\n"
    : "Avisos de regras mecânicas no código recém-escrito (detalhes em .claude/rules/geral e stacks).\n");
  const lines = findings.map((f) => `- ${f.nivel === "warn" ? "[aviso] " : ""}${f.filePath}:${f.linha} ${f.mensagem}`);
  process.stderr.write(header + lines.join("\n") + "\n");
}
