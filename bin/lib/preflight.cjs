"use strict";

// Checagens do `ai-kit doctor` para achar, antes da change, passo exigido por skill que as permissões impedem,
// e a migração de commands.coverage no `ai-kit sync`.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const yaml = require("./yaml.cjs");
const { collectorIssue, globToRegex } = require("./coverage.cjs");

const OWN_SCRIPTS = ["scripts/testes-cobertura.cjs", "scripts/testes-cobertura.mjs", "scripts/testes-cobertura.js"];

// Comandos que as skills e agentes do kit mandam rodar sem parar para aprovação.
const REQUIRED_BASH = [
  ["aplicar-change", "openspec list --json"],
  ["aplicar-change", "openspec validate x --strict"],
  ["aplicar-change", "ai-kit start x"],
  ["aplicar-change", "ai-kit telemetry --target ."],
  ["aplicar-change", "ai-kit doctor --target ."],
  ["retomar-change", "git status --short"],
  ["retomar-change", "git log -n 3 --oneline"],
  ["implementar-bloco", "git diff --stat"]
];
const REQUIRED_READS = [
  ["aplicar-change", ".ai/project.yaml"],
  ["aplicar-change", "openspec/changes/x/tasks.md"],
  ["rodar-testes", ".tmp/cobertura/x/resumo.json"],
  ["rodar-testes", ".tmp/logs/saida-1.log"],
  ["homologar-change", ".tmp/homologacao/x/saida.log"]
];

function loadPermissions(root) {
  const perms = { allow: [], deny: [], ask: [] };
  for (const name of ["settings.json", "settings.local.json"]) {
    let json;
    try { json = JSON.parse(fs.readFileSync(path.join(root, ".claude", name), "utf8")); } catch (_) { continue; }
    for (const key of Object.keys(perms)) {
      const list = json && json.permissions && json.permissions[key];
      if (Array.isArray(list)) perms[key].push(...list);
    }
  }
  return perms;
}

// Regra `Bash(...)` que casa com o comando, ou undefined.
function bashRule(rules, command) {
  return rules.find((rule) => {
    if (rule === "Bash") return true;
    const m = /^Bash\((.*)\)$/.exec(rule);
    if (!m) return false;
    const pattern = m[1].replace(/:\*$/, " *");
    const toRegex = (p) => new RegExp("^" + p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
    return toRegex(pattern).test(command) || (pattern.endsWith(" *") && toRegex(pattern.slice(0, -2)).test(command));
  });
}

function readRule(rules, file) {
  return rules.find((rule) => {
    const m = /^Read\((.*)\)$/.exec(rule);
    return Boolean(m) && !m[1].startsWith("~") && globToRegex(m[1].replace(/^\.?\//, "")).test(file);
  });
}

function trackedFiles(root) {
  try {
    return execFileSync("git", ["-C", root, "-c", "core.quotepath=false", "ls-files"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024
    }).split(/\r?\n/).filter(Boolean);
  } catch (_) {
    return [];
  }
}

function permissionWarnings(root, cfg) {
  const warnings = [];
  const perms = loadPermissions(root);
  const commands = [];
  for (const key of ["build", "test", "lint", "sanity_build"]) commands.push([`commands.${key}`, cfg.commands[key]]);
  for (const key of ["suites", "coverage"]) {
    for (const [name, cmd] of Object.entries(cfg.commands[key] || {})) commands.push([`commands.${key}.${name}`, cmd]);
  }
  const steps = [...REQUIRED_BASH, ...commands.filter(([, cmd]) => cmd)];

  for (const [who, cmd] of steps) {
    const denied = bashRule(perms.deny, cmd);
    const asked = bashRule(perms.ask, cmd);
    if (denied) warnings.push(`${who}: "${cmd}" é impedido pelo deny ${denied}.`);
    else if (asked) warnings.push(`${who}: "${cmd}" vai parar em aprovação (ask ${asked}).`);
    else if (!bashRule(perms.allow, cmd)) warnings.push(`${who}: "${cmd}" não está em permissions.allow (rode ai-kit sync ou use permissions.extra_allow).`);
  }

  const reads = [...REQUIRED_READS, ...Object.entries(cfg.paths).map(([k, v]) => [`paths.${k}`, v])];
  for (const [who, file] of reads) {
    const denied = readRule(perms.deny, file);
    if (denied) warnings.push(`${who}: leitura de "${file}" é impedida pelo deny ${denied}.`);
  }

  // Código versionado escondido por um deny de saída de build: o implementar-bloco não consegue lê-lo.
  const code = trackedFiles(root).filter((f) => /\.(cs|ts|tsx|js|jsx|cjs|mjs)$/i.test(f));
  for (const rule of new Set(perms.deny)) {
    const hidden = code.filter((f) => readRule([rule], f));
    if (hidden.length) warnings.push(`implementar-bloco: o deny ${rule} esconde ${hidden.length} arquivo(s) versionado(s), ex.: ${hidden[0]}.`);
  }
  return warnings;
}

function suggestedCoverage(cfg) {
  const lines = [];
  const stacks = cfg.stacks.map((s) => s.toLowerCase());
  if (stacks.includes("dotnet")) lines.push('api: "ai-kit coverage dotnet --suite api"');
  if (stacks.includes("react")) lines.push('web: "ai-kit coverage react --suite web"');
  return lines;
}

function coverageWarnings(root, cfg) {
  const coverage = cfg.commands.coverage || {};
  const names = Object.keys(coverage);
  const suggestion = suggestedCoverage(cfg);
  if (names.length === 0) {
    if (suggestion.length === 0 && !cfg.commands.test) return [];
    const hint = suggestion.length ? ` Sugestão em commands.coverage: ${suggestion.join(" | ")}` : "";
    return [`commands.coverage ausente: a cobertura não será medida.${hint}`];
  }

  const warnings = [];
  if (!coverage.all) {
    for (const suite of Object.keys(cfg.commands.suites || {})) {
      if (!coverage[suite]) warnings.push(`commands.coverage.${suite} ausente (suíte existe em commands.suites).`);
    }
  }
  for (const [name, cmd] of Object.entries(coverage)) {
    const key = `commands.coverage.${name}`;
    const kit = cmd.match(/^ai-kit\s+coverage\s+(\S+)/);
    if (kit) {
      const suite = (cmd.match(/--suite\s+(\S+)/) || [])[1] || kit[1];
      const dir = (cmd.match(/--dir\s+(\S+)/) || [])[1] || cfg.roots[suite] || ".";
      const issue = collectorIssue(kit[1], path.resolve(root, dir), root);
      if (issue) warnings.push(`${key}: coletor de cobertura indisponível (${issue}).`);
      continue;
    }
    const script = cmd.match(/^node\s+(\S+)/);
    if (script && !fs.existsSync(path.resolve(root, script[1]))) warnings.push(`${key}: script "${script[1]}" não existe.`);
  }
  return warnings;
}

// Insere commands.coverage apontando para o script próprio, preservando o resto do texto. null = não mexer.
function insertCoverage(text, command) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const block = (indent) => [`${indent}coverage:`, `${indent}  all: "${command}"`];
  const start = lines.findIndex((l) => /^commands:\s*(#.*)?$/.test(l));
  if (start < 0) {
    if (lines.some((l) => /^commands\s*:/.test(l))) return null;
    return `${text.replace(/\s*$/, "")}${eol}${eol}commands:${eol}${block("  ").join(eol)}${eol}`;
  }
  const child = lines.slice(start + 1).find((l) => l.trim() && !l.trim().startsWith("#"));
  const indent = (child && child.match(/^ +/) ? child.match(/^ +/)[0] : "  ");
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || /^[ #]/.test(lines[end]))) end++;
  const empty = lines.slice(start + 1, end).findIndex((l) => new RegExp(`^${indent}coverage:\\s*(\\{\\s*\\}|~|null)?\\s*(#.*)?$`).test(l));
  if (empty >= 0) lines.splice(start + 1 + empty, 1, ...block(indent));
  else lines.splice(start + 1, 0, ...block(indent));
  return lines.join(eol);
}

// Projeto com script próprio e sem commands.coverage: { file, script, text } a gravar, ou null.
function planCoverageMigration(root) {
  const file = path.join(root, ".ai", "project.yaml");
  let text;
  let doc;
  try {
    text = fs.readFileSync(file, "utf8");
    doc = yaml.parse(text);
  } catch (_) {
    return null;
  }
  const current = doc && doc.commands ? doc.commands.coverage : undefined;
  const isEmpty = current === undefined || current === null
    || (typeof current === "object" && Object.keys(current).length === 0);
  const script = OWN_SCRIPTS.find((s) => fs.existsSync(path.join(root, s)));
  if (!isEmpty || !script) return null;

  const next = insertCoverage(text, `node ${script}`);
  if (next === null) return null;
  try {
    if (yaml.parse(next).commands.coverage.all !== `node ${script}`) return null;
  } catch (_) {
    return null;
  }
  return { file, script, text: next };
}

module.exports = { permissionWarnings, coverageWarnings, planCoverageMigration };
