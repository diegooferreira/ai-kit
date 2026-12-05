#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const yaml = require("./lib/yaml.cjs");
const { collectTelemetry, lintDiff } = require("./lib/telemetry.cjs");
const { permissionWarnings, coverageWarnings, planCoverageMigration } = require("./lib/preflight.cjs");

const KIT_ROOT = path.resolve(__dirname, "..");
const CORE_DIR = path.join(KIT_ROOT, "core");
const STACKS_DIR = path.join(KIT_ROOT, "stacks");
const LOCK_REL = ".ai/ai-kit.lock.json";
const KIT_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(KIT_ROOT, "package.json"), "utf8")).version; } catch (_) { return "0.0.0"; }
})();

const VALID_MODES = ["multi-ia", "claude", "gemini"];
const EPHEMERAL_PATH_KEYS = new Set(["qa_sandbox"]);

// Regras de fronteira multi-IA: removidas em ai.mode == "claude"; em multi-ia viram "ask" (nunca "deny"),
// para que um pedido explicito do usuario possa ser aprovado e executado.
const MULTI_IA_ONLY_DENY = new Set([
  "Bash(openspec archive *)",
  "Bash(git commit *)",
  "Bash(git push *)",
  "Edit(**/openspec/specs/**)",
  "Edit(**/openspec/changes/*/proposal.md)",
  "Edit(**/openspec/changes/*/design.md)",
  "Edit(**/openspec/changes/*/specs/**)",
  "Write(**/openspec/specs/**)",
  "Write(**/openspec/changes/*/proposal.md)",
  "Write(**/openspec/changes/*/design.md)",
  "Write(**/openspec/changes/*/specs/**)",
  "MultiEdit(**/openspec/specs/**)",
  "MultiEdit(**/openspec/changes/*/proposal.md)",
  "MultiEdit(**/openspec/changes/*/design.md)",
  "MultiEdit(**/openspec/changes/*/specs/**)"
]);

// Fora da fronteira e sem segredo: economia de contexto, nao veto. Sempre "ask".
const ALWAYS_ASK = new Set([
  "Read(openspec/changes/archive/**)",
  "Read(.ai-kit-backup/**)"
]);

const REQUIRED_HOOKS = [
  "proteger-arquivos.cjs",
  "verificar-regras.cjs",
  "filtrar-saida-testes.cjs",
  "regras-mecanicas.cjs",
  "worker-bridge.cjs"
];

function printHelp() {
  console.log(`
ai-kit v${KIT_VERSION} — Biblioteca Central Multi-IA + Studio + Worker Telegram

Comandos:
  ai-kit studio [opcoes]     Abre o AI-Kit Studio (painel web local de gestao e playbooks)
  ai-kit worker <subcmd>     Orquestrador Multi-IA headless via Telegram (setup-telegram|start|status|approve|doctor)
  ai-kit sync [opcoes]       Sincroniza Core (.agent/.claude/shared) + Stack Packs
  ai-kit doctor [opcoes]     Valida ponteiros, paths:, hooks .cjs, blindagens anti-vibe-coding e redundancias
  ai-kit telemetry [opcoes]  Coleta telemetria deterministica do git (diff_hash, risco, testes)
  ai-kit start <change>      Cria/retoma a branch feat/<change> antes de editar (no-op se ja estiver em branch/worktree dedicada)
  ai-kit close <change>      Fecha a change: gates, archive, commit, merge --no-ff, push, remove worktree (--target <dir> --type <tipo> --message <resumo> --aceitar-diff <motivo> --homologacao-humana <o que validou>)
  ai-kit lint-diff [opcoes]  Aplica as regras mecanicas as linhas adicionadas do diff (exit 1 se houver block)
  ai-kit coverage <stack>    Roda os testes e mede a cobertura (dotnet|react; --suite --dir --target). Exit: 0 ok, 1 falhou, 2 nao medida, 3 abaixo do piso
  ai-kit list-stacks         Lista todos os Stack Packs disponiveis com custo estimado em tokens

Opcoes comuns:
  --target <dir>             Diretorio do projeto (padrao: .)
  --mode <modo>              multi-ia | claude | gemini (padrao: le .ai/project.yaml)
  --stacks <a,b,c>           Stacks separadas por virgula (padrao: le .ai/project.yaml)
  --adopt                    Faz backup de arquivos nao-gerenciados antes de substituir
  --prune                    (sync) Remove arquivos orfaos managed-by: ai-kit fora do plano atual
  --dry-run                  Mostra o que seria feito sem gravar arquivos
  --strict                   (doctor) Trata alertas (WARN) como erro (exit 1)
  --drift                    (doctor) Compara arquivos gerenciados com .ai/ai-kit.lock.json e com o core
  --json                     (telemetry, lint-diff) Imprime saida estruturada em JSON
  --port <numero>            (studio) Porta local do Studio (padrao: 4789)
  --no-open                  (studio) Nao abre o navegador automaticamente

Exemplos:
  ai-kit studio
  ai-kit worker setup-telegram
  ai-kit worker start
  ai-kit sync --target . --prune
  ai-kit sync --adopt --mode multi-ia --stacks dotnet,react,postgresql --target .
  ai-kit doctor --strict --target .
  ai-kit telemetry --target .
  ai-kit lint-diff --target . --json
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const cmd = args[0] && !args[0].startsWith("-") ? args.shift() : null;
  const opts = {
    target: ".",
    mode: null,
    stacks: null,
    adopt: false,
    prune: false,
    dryRun: false,
    strict: false,
    drift: false,
    json: false,
    port: 4789,
    noOpen: false,
    help: false
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--adopt") opts.adopt = true;
    else if (a === "--prune") opts.prune = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--strict") opts.strict = true;
    else if (a === "--drift") opts.drift = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--no-open") opts.noOpen = true;
    else if (a === "--target" && args[i + 1]) opts.target = args[++i];
    else if (a === "--mode" && args[i + 1]) opts.mode = args[++i];
    else if (a === "--stacks" && args[i + 1]) opts.stacks = args[++i];
    else if (a === "--port" && args[i + 1]) opts.port = Number(args[++i]) || 4789;
    else if (a === "--project" && args[i + 1]) { i++; }
  }
  return { cmd, opts };
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim() !== "";
}

// Mapa de strings: descarta valores vazios e não-escalares (ex.: `plan: ""`).
function stringMap(obj) {
  const out = {};
  if (!isPlainObject(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "number") out[k] = String(v);
    else if (isNonEmptyString(v)) out[k] = v.trim();
  }
  return out;
}

function parseProjectYaml(filePath) {
  const result = {
    exists: false,
    mode: null,
    stacks: [],
    paths: {},
    commands: {},
    limits: {},
    automation: {},
    reviewers: [],
    guardrails: {},
    permissions: {},
    roots: {},
    coverage: {},
    raw: {},
    parseError: null
  };
  if (!fs.existsSync(filePath)) return result;

  result.exists = true;
  let doc;
  try {
    doc = yaml.parse(fs.readFileSync(filePath, "utf8"));
  } catch (e) {
    result.parseError = e.message;
    return result;
  }
  if (!isPlainObject(doc)) return result;

  result.raw = doc;
  if (isPlainObject(doc.ai) && isNonEmptyString(doc.ai.mode)) result.mode = doc.ai.mode.trim();
  if (Array.isArray(doc.stacks)) result.stacks = doc.stacks.filter(isNonEmptyString).map((s) => s.trim());

  result.paths = stringMap(doc.paths);
  result.limits = stringMap(doc.limits);
  if (isPlainObject(doc.commands)) {
    const { suites, coverage, ...flat } = doc.commands;
    result.commands = stringMap(flat);
    if (isPlainObject(coverage)) result.commands.coverage = stringMap(coverage);
    if (isPlainObject(suites)) result.commands.suites = stringMap(suites);
  }
  if (isPlainObject(doc.automation)) result.automation = doc.automation;
  if (Array.isArray(doc.reviewers)) result.reviewers = doc.reviewers.filter(isPlainObject);
  if (isPlainObject(doc.guardrails)) result.guardrails = doc.guardrails;
  if (isPlainObject(doc.permissions)) result.permissions = doc.permissions;
  if (isPlainObject(doc.roots)) result.roots = doc.roots;
  if (isPlainObject(doc.coverage)) result.coverage = doc.coverage;
  return result;
}

// Valida o contrato de .ai/project.yaml (tipo e enum por chave). Devolve uma mensagem por problema.
function validateProjectContract(doc) {
  const issues = [];
  if (!isPlainObject(doc)) return issues;
  const show = (v) => (v === undefined ? "(ausente)" : typeof v === "string" ? `"${v}"` : JSON.stringify(v));
  const bad = (key, got, expected) => issues.push(`${key} = ${show(got)} invalido (esperado: ${expected}).`);
  const section = (key) => {
    const v = doc[key];
    if (v === undefined || v === null) return null;
    if (!isPlainObject(v)) { bad(key, v, "mapa de chaves"); return null; }
    return v;
  };
  const oneOf = (obj, base, key, values) => {
    const v = obj[key];
    if (v === undefined || v === null) return;
    if (!values.includes(v)) bad(`${base}.${key}`, v, values.join(" | "));
  };
  const stringList = (v, key) => {
    if (v === undefined || v === null) return;
    if (!Array.isArray(v) || !v.every(isNonEmptyString)) bad(key, v, "lista de strings");
  };

  const ai = section("ai");
  if (ai && ai.mode !== undefined && ai.mode !== null && ![...VALID_MODES, "multi"].includes(ai.mode)) {
    bad("ai.mode", ai.mode, VALID_MODES.join(" | "));
  }
  stringList(doc.stacks, "stacks");

  const auto = section("automation");
  if (auto) {
    oneOf(auto, "automation", "explore", ["ask", "auto"]);
    oneOf(auto, "automation", "close", ["pc", "telegram"]);
    if (auto.max_auto_fix !== undefined && auto.max_auto_fix !== null && !(Number.isInteger(auto.max_auto_fix) && auto.max_auto_fix >= 0)) {
      bad("automation.max_auto_fix", auto.max_auto_fix, "inteiro >= 0");
    }
    if (auto.resume_on_quota !== undefined && auto.resume_on_quota !== null && typeof auto.resume_on_quota !== "boolean") {
      bad("automation.resume_on_quota", auto.resume_on_quota, "true | false");
    }
  }

  const cmds = section("commands");
  if (cmds) {
    for (const key of ["build", "test", "lint", "sanity_build"]) {
      if (cmds[key] !== undefined && cmds[key] !== null && typeof cmds[key] !== "string") bad(`commands.${key}`, cmds[key], "string");
    }
    for (const key of ["suites", "coverage"]) {
      const map = cmds[key];
      if (map === undefined || map === null) continue;
      if (!isPlainObject(map)) bad(`commands.${key}`, map, "mapa nome -> comando");
      else for (const [name, cmd] of Object.entries(map)) {
        if (typeof cmd !== "string") bad(`commands.${key}.${name}`, cmd, "string");
      }
    }
  }

  const coverage = section("coverage");
  if (coverage) {
    const floors = coverage.floors;
    if (floors !== undefined && floors !== null) {
      if (!isPlainObject(floors)) bad("coverage.floors", floors, "{ critical, default }");
      else for (const [name, v] of Object.entries(floors)) {
        const valid = ["critical", "default"].includes(name) && typeof v === "number" && v >= 0 && v <= 100;
        if (!valid) bad(`coverage.floors.${name}`, v, "critical | default com numero de 0 a 100");
      }
    }
    stringList(coverage.critical, "coverage.critical");
    stringList(coverage.exclude, "coverage.exclude");
  }

  if (doc.reviewers !== undefined && doc.reviewers !== null) {
    if (!Array.isArray(doc.reviewers)) bad("reviewers", doc.reviewers, "lista de { skill, paths }");
    else doc.reviewers.forEach((r, i) => {
      if (!isPlainObject(r)) return bad(`reviewers[${i}]`, r, "{ skill, paths }");
      if (!isNonEmptyString(r.skill)) bad(`reviewers[${i}].skill`, r.skill, "string nao vazia");
      stringList(r.paths, `reviewers[${i}].paths`);
    });
  }

  const guard = section("guardrails");
  if (guard) oneOf(guard, "guardrails", "ternary", ["block", "warn", "off"]);

  const perms = section("permissions");
  if (perms) stringList(perms.extra_allow, "permissions.extra_allow");

  const roots = section("roots");
  if (roots) {
    for (const [k, v] of Object.entries(roots)) {
      if (typeof v !== "string") bad(`roots.${k}`, v, "string (caminho relativo)");
    }
  }
  return issues;
}

function walkFiles(dir, baseDir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const base = baseDir || dir;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, base));
    } else if (entry.isFile()) {
      out.push({ full, rel: path.relative(base, full) });
    }
  }
  return out;
}

// Só os primeiros 400 caracteres: o marcador fica no frontmatter/cabeçalho, nunca no corpo.
function isManagedFile(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(400);
    const n = fs.readSync(fd, buf, 0, 400, 0);
    const head = buf.toString("utf8", 0, n);
    return head.includes("managed-by: ai-kit") || head.includes('"_managedBy": "ai-kit"');
  } catch (_) {
    return false;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
  }
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function removeEmptyDirs(dirPath, stopAt) {
  let cur = dirPath;
  while (cur && cur !== stopAt && fs.existsSync(cur)) {
    const items = fs.readdirSync(cur);
    if (items.length > 0) break;
    fs.rmdirSync(cur);
    cur = path.dirname(cur);
  }
}

function timestampSlug() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function listAvailableStacks() {
  if (!fs.existsSync(STACKS_DIR)) return [];
  return fs.readdirSync(STACKS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

const STACK_FRAGMENT = "settings.fragment.json";

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function normalizeRoot(value) {
  const s = String(value == null ? "" : value).trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  return s === "." ? "" : s;
}

// Troca {{roots.x}} nos globs do frontmatter da stack; sem valor vira `**` (e `**/**` colapsa).
function applyRoots(content, roots) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return content;
  const fm = m[1]
    .replace(/\{\{\s*roots\.([a-zA-Z0-9_-]+)\s*\}\}/g, (_, key) => normalizeRoot(roots && roots[key]) || "**")
    .replace(/\*\*(?:\/\*\*)+/g, "**");
  return content.slice(0, m.index) + m[0].replace(m[1], () => fm) + content.slice(m.index + m[0].length);
}

function mergeDeep(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return [...new Set([...a, ...b])];
  if (isPlainObject(a) && isPlainObject(b)) {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = k in a ? mergeDeep(a[k], v) : v;
    return out;
  }
  return b;
}

// Interpretadores, shells e wrappers: como comando de uma regra com curinga (ou derivada) equivalem a "executar qualquer coisa".
const WILDCARD_UNSAFE_TOOLS = new Set([
  "bash", "sh", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "busybox", "pwsh", "powershell", "cmd", "wsl",
  "node", "deno", "bun", "python", "py", "perl", "ruby", "php", "lua", "eval", "exec", "env", "sudo", "su", "doas",
  "xargs", "find", "awk", "gawk", "sed", "nohup", "timeout", "time", "nice", "command", "builtin", "start",
  "curl", "wget", "ssh", "scp", "nc", "ncat", "telnet"
]);
// Executores de pacote: `npx vitest *` é aceitável, mas `npx *`, `pnpm dlx *` e `npm exec *` liberam qualquer pacote/comando.
const WILDCARD_RUNNERS = new Set(["npx", "pnpx", "bunx", "uvx", "pipx", "tsx", "ts-node", "dlx", "exec", "x"]);

// Prefixos VAR=valor aceitos antes do comando; qualquer outro (PATH, NODE_OPTIONS, LD_*...) é recusado.
const SAFE_ENV_PREFIXES = new Set(["CI", "NODE_ENV"]);
// Palavras de UNSAFE comuns como subcomando (`npm start`); só barram na posição do executável.
const SUBCOMMAND_OK = new Set(["start", "time", "find", "command", "builtin"]);

// Basename do token, sem extensão executável do Windows nem sufixo de versão (python3.11 -> python).
// Repete até estabilizar: `node.exe.`, `python3.11.exe` e `bash.sh.exe` caem no nome base.
function launcherName(token) {
  let cur = String(token).split(/[\\/]/).pop().toLowerCase();
  for (;;) {
    const next = cur
      .replace(/[.\s]+$/, "")
      .replace(/\.(exe|cmd|bat|com|ps1|vbs|msi|scr|sh|py|js)$/, "")
      .replace(/[\d.]+$/, "");
    if (next === cur) return cur;
    cur = next;
  }
}

// Analisa o texto do comando antes do primeiro curinga. Devolve o motivo da recusa ou null.
function launcherIssue(head, wildcard) {
  if (/["'\\`]/.test(head)) return "aspas, crase ou barra invertida no comando (nao e possivel validar o executavel)";
  const tokens = head.trim().split(/\s+/).filter(Boolean);
  let start = 0;
  while (start < tokens.length && /^[A-Za-z_]\w*=/.test(tokens[start])) {
    const name = tokens[start].split("=")[0];
    if (!SAFE_ENV_PREFIXES.has(name)) return `atribuicao de ambiente "${name}=" antes do comando`;
    start++;
  }
  const cmdTokens = tokens.slice(start);
  if (cmdTokens.length === 0) return "curinga sem comando";
  if (WILDCARD_UNSAFE_TOOLS.has(launcherName(cmdTokens[0]))) return `"${cmdTokens[0]}" e um shell/interpretador/wrapper generico`;
  // Demais posições: flags e `--` não contam como pacote/subcomando.
  const words = cmdTokens.slice(1).filter((t) => t !== "--" && !t.startsWith("-"));
  const unsafe = words.find((t) => WILDCARD_UNSAFE_TOOLS.has(launcherName(t)) && !SUBCOMMAND_OK.has(launcherName(t)));
  if (unsafe) return `"${unsafe}" e um shell/interpretador/wrapper generico`;
  if (wildcard) {
    const all = [cmdTokens[0], ...words];
    const lastWord = all[all.length - 1];
    if (WILDCARD_RUNNERS.has(launcherName(lastWord))) {
      return `curinga apos "${lastWord}" sem pacote explicito executa qualquer coisa`;
    }
  }
  return null;
}

// Motivo de recusa de uma regra vinda de permissions.extra_allow, ou null se pode entrar no allow.
// Só aceita `Bash(...)` com o nome da ferramenta exato; qualquer outra forma de "Bash" é recusada.
function allowRuleIssue(rule) {
  const r = String(rule).trim();
  if (/^bash$/i.test(r)) return "Bash sem padrao libera todos os comandos";
  if (/^bash\s*\(/i.test(r) && !/^Bash\(/.test(r)) return "nome da ferramenta deve ser exatamente Bash";
  const m = /^Bash\(([\s\S]*)\)$/.exec(r);
  if (!m) return null;
  const inner = m[1].trim().replace(/:\*$/, " *");
  if (!inner || /^[*\s]+$/.test(inner)) return "curinga sem comando";
  const wildcard = inner.includes("*");
  const head = inner.split("*")[0];
  if (wildcard && head.trim() === "") return "curinga antes do primeiro token do comando";
  if (wildcard && !/\s$/.test(head)) return "curinga colado ao comando (use `<comando> *`)";
  return launcherIssue(head, wildcard);
}

// Comando de commands.* só vira regra se for literal: sem curinga, parênteses, encadeamento ou redirecionamento.
function commandRuleIssue(cmd) {
  if (/[\r\n]/.test(cmd)) return "contem quebra de linha";
  if (/[*()`$;|&<>]/.test(cmd)) return "contem caractere de shell ou curinga";
  return launcherIssue(cmd, true);
}

// allow derivado de commands.*: o comando exato e o comando com argumentos extras.
function commandAllowRules(cfg, warnings) {
  const cmds = [];
  for (const key of ["build", "test", "lint", "sanity_build"]) cmds.push([`commands.${key}`, cfg.commands[key]]);
  if (cfg.commands.suites) {
    for (const [name, cmd] of Object.entries(cfg.commands.suites)) cmds.push([`commands.suites.${name}`, cmd]);
  }
  const rules = [];
  for (const [key, cmd] of cmds) {
    if (!isNonEmptyString(cmd)) continue;
    const issue = commandRuleIssue(cmd);
    if (issue) {
      if (warnings) warnings.push(`${key} fora do allow derivado (${issue}); use permissions.extra_allow se for intencional.`);
      continue;
    }
    // Comando de um token só (ex.: `npx`, `dotnet`) ganha apenas a regra exata: `<cmd> *` liberaria qualquer subcomando.
    rules.push(`Bash(${cmd.trim()})`);
    if (cmd.trim().split(/\s+/).length > 1) rules.push(`Bash(${cmd.trim()} *)`);
  }
  for (const [name, cmd] of Object.entries(cfg.commands.coverage || {})) {
    rules.push(...coverageAllowRules(`commands.coverage.${name}`, cmd.trim(), warnings));
  }
  return rules;
}

// Script próprio de cobertura: `node <arquivo do repo>` entra só como regra exata, sem argumentos nem curinga.
const OWN_NODE_SCRIPT = /^node (?![-/])[\w./-]+\.[cm]?js$/;

function coverageAllowRules(key, cmd, warnings) {
  if (OWN_NODE_SCRIPT.test(cmd) && !cmd.split(/[ /]/).includes("..")) return [`Bash(${cmd})`];
  const issue = commandRuleIssue(cmd);
  if (issue) {
    if (warnings) warnings.push(`${key} fora do allow derivado (${issue}); use permissions.extra_allow se for intencional.`);
    return [];
  }
  if (cmd.split(/\s+/).length === 1) return [`Bash(${cmd})`];
  return [`Bash(${cmd})`, `Bash(${cmd} *)`];
}

// settings.base.json + settings.fragment.json das stacks + extra_allow + allow dos commands.
function buildSettings(mode, stacks, cfg, warnings) {
  let merged = JSON.parse(fs.readFileSync(path.join(CORE_DIR, ".claude", "settings.base.json"), "utf8"));
  const known = listAvailableStacks();
  for (const stack of stacks.filter((st) => known.includes(st))) {
    const fragPath = path.join(STACKS_DIR, stack, STACK_FRAGMENT);
    if (fs.existsSync(fragPath)) merged = mergeDeep(merged, JSON.parse(fs.readFileSync(fragPath, "utf8")));
  }
  const extra = [];
  for (const rule of Array.isArray(cfg.permissions.extra_allow) ? cfg.permissions.extra_allow.filter(isNonEmptyString) : []) {
    const issue = allowRuleIssue(rule);
    if (issue) {
      if (warnings) warnings.push(`permissions.extra_allow "${rule}" ignorada (${issue}).`);
      continue;
    }
    extra.push(rule.trim());
  }
  const perms = merged.permissions || {};
  perms.allow = [...new Set([...(perms.allow || []), ...commandAllowRules(cfg, warnings), ...extra])];
  // deny fica so para segredos e ruido de build; regra de papel vira ask (o usuario aprova e a IA executa).
  const deny = perms.deny || [];
  const ask = [...(perms.ask || []), ...deny.filter((item) => ALWAYS_ASK.has(item))];
  if (mode !== "claude") ask.push(...deny.filter((item) => MULTI_IA_ONLY_DENY.has(item)), "Bash(ai-kit close *)");
  perms.deny = deny.filter((item) => !MULTI_IA_ONLY_DENY.has(item) && !ALWAYS_ASK.has(item));
  perms.ask = [...new Set(ask)];
  merged.permissions = perms;
  merged = { _managedBy: "ai-kit", ...merged };
  return JSON.stringify(merged, null, 2) + "\n";
}

function resolveSyncSetup(opts, cfg) {
  let mode = opts.mode || cfg.mode || "multi-ia";
  if (mode === "multi") mode = "multi-ia";
  if (!VALID_MODES.includes(mode)) {
    throw new Error(`modo invalido "${mode}". Use: ${VALID_MODES.join(" | ")}`);
  }
  let stacks = [];
  if (opts.stacks) {
    stacks = opts.stacks === "core-only"
      ? []
      : opts.stacks.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  } else if (cfg.stacks.length > 0) {
    stacks = cfg.stacks.map((s) => s.toLowerCase());
  }
  return { mode, stacks };
}

// Lista o que o sync grava ({rel, content}) sem tocar o disco; usada pelo sync e por `doctor --drift`.
function buildSyncPlan(mode, stacks, cfg) {
  const entries = new Map();
  const warnings = [];
  const add = (rel, content) => entries.set(rel.replace(/\\/g, "/"), content);
  const sharedSrc = path.join(CORE_DIR, "shared");
  const availableStacks = listAvailableStacks();

  const addStacks = (destRoot) => {
    for (const stack of stacks) {
      if (!availableStacks.includes(stack)) continue;
      for (const f of walkFiles(path.join(STACKS_DIR, stack))) {
        if (f.rel === STACK_FRAGMENT) continue;
        const raw = fs.readFileSync(f.full, "utf8");
        add(path.join(destRoot, "rules", "stacks", stack, f.rel), f.rel.endsWith(".md") ? applyRoots(raw, cfg.roots) : raw);
      }
    }
  };
  for (const stack of stacks) {
    if (!availableStacks.includes(stack)) {
      warnings.push(`Stack "${stack}" nao encontrada em ${STACKS_DIR}. Disponiveis: ${availableStacks.join(", ")}`);
    }
  }

  // .agent (Gemini / multi-ia): core, shared (skills + templates) e stacks
  if (mode === "multi-ia" || mode === "gemini") {
    for (const f of walkFiles(path.join(CORE_DIR, ".agent"))) add(path.join(".agent", f.rel), fs.readFileSync(f.full, "utf8"));
    for (const f of walkFiles(sharedSrc)) add(path.join(".agent", f.rel), fs.readFileSync(f.full, "utf8"));
    addStacks(".agent");
  }

  // .claude (Claude / multi-ia): core, settings composto, shared e stacks
  if (mode === "multi-ia" || mode === "claude") {
    for (const f of walkFiles(path.join(CORE_DIR, ".claude"))) {
      if (f.rel.replace(/\\/g, "/") === "settings.base.json") continue;
      add(path.join(".claude", f.rel), fs.readFileSync(f.full, "utf8"));
    }
    add(".claude/settings.json", buildSettings(mode, stacks, cfg, warnings));
    for (const f of walkFiles(sharedSrc)) add(path.join(".claude", f.rel), fs.readFileSync(f.full, "utf8"));
    addStacks(".claude");
  }
  // Modo único: a IA que fica recebe também as skills do core da outra.
  if (mode === "claude") addForeignSkills(".agent", ".claude", add, entries);
  if (mode === "gemini") addForeignSkills(".claude", ".agent", add, entries);
  return { entries, warnings };
}

function addForeignSkills(fromDir, toDir, add, entries) {
  for (const f of walkFiles(path.join(CORE_DIR, fromDir, "skills"))) {
    const rel = path.join(toDir, "skills", f.rel).replace(/\\/g, "/");
    if (entries.has(rel)) continue;
    add(rel, fs.readFileSync(f.full, "utf8").split(`${fromDir}/`).join(`${toDir}/`));
  }
}

// Arquivos do projeto (sem managed-by) que ficaram na pasta da IA removida: o sync não os move, só avisa.
function leftoverNotice(targetRoot, mode) {
  if (mode !== "claude" && mode !== "gemini") return null;
  const [from, to] = mode === "claude" ? [".agent", ".claude"] : [".claude", ".agent"];
  const left = walkFiles(path.join(targetRoot, from))
    .filter((f) => !isManagedFile(f.full))
    .map((f) => `${from}/${f.rel.replace(/\\/g, "/")}`);
  if (left.length === 0) return null;
  return [
    `[AVISO] ${from}/ ainda tem arquivos do projeto que a IA em modo ${mode} nao le:`,
    ...left.map((p) => `  - ${p}`),
    "Para migrar sem perder nada, use o prompt em: ai-kit studio > Operacoes > Trocar o Modo de IA."
  ].join("\n");
}

function applyEntry(rel, content, targetRoot, opts, backupRoot, stats, lockFiles) {
  const destFile = path.join(targetRoot, rel);
  const exists = fs.existsSync(destFile);
  const current = exists ? fs.readFileSync(destFile, "utf8") : null;

  if (exists && !isManagedFile(destFile) && current !== content) {
    if (!opts.adopt) {
      console.log(`  [PULADO]    ${rel} (customizado sem managed-by: ai-kit — use --adopt)`);
      stats.skipped++;
      return;
    }
    const backupDest = path.join(backupRoot, rel);
    if (!opts.dryRun) {
      ensureDir(path.dirname(backupDest));
      fs.copyFileSync(destFile, backupDest);
    }
    console.log(`  [BACKUP]    ${rel} -> ${path.relative(targetRoot, backupDest).replace(/\\/g, "/")}`);
    stats.backedUp++;
  }

  lockFiles[rel] = sha256(content);
  if (current === content) {
    stats.unchanged++;
    return;
  }
  if (!opts.dryRun) {
    ensureDir(path.dirname(destFile));
    fs.writeFileSync(destFile, content, "utf8");
  }
  console.log(`  [${exists ? "ATUALIZADO" : "CRIADO"} ]  ${rel}`);
  if (exists) stats.updated++;
  else stats.created++;
}

function pruneOrphans(targetRoot, expectedPaths, opts, stats) {
  const roots = [path.join(targetRoot, ".agent"), path.join(targetRoot, ".claude")];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const f of walkFiles(root)) {
      const rel = path.relative(targetRoot, f.full).replace(/\\/g, "/");
      // Nunca remove regras de dominio do projeto
      if (rel.startsWith(".claude/rules/dominio/")) continue;
      if (expectedPaths.has(rel)) continue;
      if (!isManagedFile(f.full)) continue;

      if (!opts.dryRun) {
        fs.unlinkSync(f.full);
        removeEmptyDirs(path.dirname(f.full), root);
      }
      console.log(`  [REMOVIDO]  ${rel} (orfao managed-by: ai-kit)`);
      stats.pruned++;
    }
  }
}

function runSync(opts) {
  const targetRoot = path.resolve(opts.target);
  const projectYamlPath = path.join(targetRoot, ".ai", "project.yaml");
  let cfg = parseProjectYaml(projectYamlPath);
  const migration = planCoverageMigration(targetRoot);
  if (migration) {
    cfg = { ...cfg, commands: { ...cfg.commands, coverage: { all: `node ${migration.script}` } } };
  }

  let setup;
  try {
    setup = resolveSyncSetup(opts, cfg);
  } catch (e) {
    console.error(`Erro: ${e.message}`);
    process.exit(1);
  }
  const { mode, stacks } = setup;
  if (cfg.parseError) {
    console.error(`Erro: .ai/project.yaml invalido (${cfg.parseError})`);
    process.exit(1);
  }

  console.log(`\nai-kit sync -> ${targetRoot}`);
  console.log(`  Modo:   ${mode}${cfg.exists ? " (project.yaml detectado)" : " (sem .ai/project.yaml)"}`);
  console.log(`  Stacks: ${stacks.length ? stacks.join(", ") : "core-only"}`);
  if (opts.prune) console.log("  Prune:  ativo (remove orfaos managed-by: ai-kit)");
  if (opts.dryRun) console.log("  [DRY-RUN] Nenhum arquivo sera gravado.");
  console.log("");

  const backupRoot = path.join(targetRoot, ".ai-kit-backup", timestampSlug());
  const stats = { created: 0, updated: 0, unchanged: 0, skipped: 0, backedUp: 0, pruned: 0 };
  if (migration) {
    if (!opts.dryRun) fs.writeFileSync(migration.file, migration.text, "utf8");
    console.log(`  [MIGRADO]   .ai/project.yaml: commands.coverage.all -> node ${migration.script}`);
  }
  const plan = buildSyncPlan(mode, stacks, cfg);
  for (const w of plan.warnings) console.log(`  [AVISO]     ${w}`);

  const lockFiles = {};
  for (const [rel, content] of plan.entries) {
    applyEntry(rel, content, targetRoot, opts, backupRoot, stats, lockFiles);
  }

  if (opts.prune) {
    pruneOrphans(targetRoot, new Set(plan.entries.keys()), opts, stats);
  }

  if (!opts.dryRun) {
    const sorted = Object.fromEntries(Object.entries(lockFiles).sort(([a], [b]) => (a < b ? -1 : 1)));
    const lockPath = path.join(targetRoot, LOCK_REL);
    ensureDir(path.dirname(lockPath));
    fs.writeFileSync(lockPath, JSON.stringify({ version: KIT_VERSION, files: sorted }, null, 2) + "\n", "utf8");
  }

  console.log(`\nResumo sync: ${stats.created} criado(s), ${stats.updated} atualizado(s), ${stats.unchanged} igual(is), ${stats.skipped} pulado(s), ${stats.backedUp} backup(s), ${stats.pruned} removido(s).`);
  const notice = leftoverNotice(targetRoot, mode);
  if (notice) console.log(`\n${notice}`);
  if (!cfg.exists) {
    console.log("Dica: crie .ai/project.yaml, .ai/modelos.md e docs/ antes de rodar ai-kit doctor.");
  }
}

// Compara o disco com o lock do último sync e com o que o core geraria hoje.
function computeDrift(targetRoot, opts, cfg) {
  let lock = null;
  try { lock = JSON.parse(fs.readFileSync(path.join(targetRoot, LOCK_REL), "utf8")); } catch (_) {}
  const setup = resolveSyncSetup(opts, cfg);
  const plan = buildSyncPlan(setup.mode, setup.stacks, cfg);
  const items = [];
  for (const [rel, content] of plan.entries) {
    const full = path.join(targetRoot, rel);
    if (!fs.existsSync(full)) { items.push(`${rel}: ausente (rode ai-kit sync)`); continue; }
    const diskHash = sha256(fs.readFileSync(full, "utf8"));
    if (diskHash === sha256(content)) continue;
    const locked = lock && lock.files ? lock.files[rel] : undefined;
    if (locked === undefined) items.push(`${rel}: diverge do core e nao consta no lock`);
    else if (locked !== diskHash) items.push(`${rel}: editado localmente desde o ultimo sync`);
    else items.push(`${rel}: desatualizado em relacao ao core (rode ai-kit sync)`);
  }
  if (lock && lock.files) {
    for (const rel of Object.keys(lock.files)) {
      if (!plan.entries.has(rel) && fs.existsSync(path.join(targetRoot, rel))) {
        items.push(`${rel}: fora do plano atual (orfao; use sync --prune)`);
      }
    }
  }
  return { hasLock: Boolean(lock), items };
}

function hasFrontmatterKey(filePath, key) {
  const raw = fs.readFileSync(filePath, "utf8");
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return false;
  const re = new RegExp(`^${key}:`, "m");
  return re.test(m[1]);
}

function stripJsComments(code) {
  return String(code || "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\r?\n/)
    .map((line) => (/^\s*\/\//.test(line) ? "" : line.replace(/\s+\/\/.*$/, "")))
    .join("\n");
}

function runDoctor(opts) {
  const targetRoot = path.resolve(opts.target);
  const projectYamlPath = path.join(targetRoot, ".ai", "project.yaml");
  const cfg = parseProjectYaml(projectYamlPath);

  let errors = 0;
  let warns = 0;

  const ok = (msg) => console.log(`  [OK]    ${msg}`);
  const warn = (msg) => { warns++; console.log(`  [WARN]  ${msg}`); };
  const err = (msg) => { errors++; console.log(`  [ERRO]  ${msg}`); };

  console.log(`\nai-kit doctor v${KIT_VERSION} -> ${targetRoot}\n`);

  // 1. Contrato .ai/project.yaml
  if (!cfg.exists) {
    err(".ai/project.yaml nao encontrado. Execute o scaffold do projeto primeiro.");
  } else if (cfg.parseError) {
    err(`.ai/project.yaml invalido: ${cfg.parseError}`);
  } else {
    ok(`.ai/project.yaml encontrado (mode=${cfg.mode || "nao definido"}, stacks=${cfg.stacks.join(",") || "core-only"})`);
    const issues = validateProjectContract(cfg.raw);
    if (issues.length === 0) ok("project.yaml segue o contrato (chaves, tipos e enums)");
    for (const issue of issues) err(`project.yaml: ${issue}`);
    const known = listAvailableStacks();
    for (const st of cfg.stacks) {
      if (!known.includes(st.toLowerCase())) warn(`Stack "${st}" de project.yaml nao existe no kit (disponiveis: ${known.join(", ")}).`);
    }
  }

  // 2. Ponteiros de paths:
  for (const [k, relPath] of Object.entries(cfg.paths)) {
    if (EPHEMERAL_PATH_KEYS.has(k)) {
      ok(`paths.${k} -> ${relPath} (efemero)`);
      continue;
    }
    const full = path.join(targetRoot, relPath);
    if (fs.existsSync(full)) ok(`paths.${k} -> ${relPath}`);
    else err(`paths.${k} aponta para "${relPath}", mas o arquivo/pasta nao existe.`);
  }

  // 3. AGENTS.md e CLAUDE.md
  const agentsPath = path.join(targetRoot, "AGENTS.md");
  if (!fs.existsSync(agentsPath)) {
    err("AGENTS.md nao encontrado na raiz.");
  } else {
    const lines = fs.readFileSync(agentsPath, "utf8").split(/\r?\n/).length;
    if (lines > 60) warn(`AGENTS.md tem ${lines} linhas (recomendado <= 60).`);
    else ok(`AGENTS.md (${lines} linhas)`);
  }

  const mode = !cfg.mode || cfg.mode === "multi" ? "multi-ia" : cfg.mode;
  const claudePath = path.join(targetRoot, "CLAUDE.md");
  if (mode !== "gemini") {
    if (!fs.existsSync(claudePath)) {
      err("CLAUDE.md nao encontrado na raiz.");
    } else {
      const lines = fs.readFileSync(claudePath, "utf8").split(/\r?\n/).length;
      if (lines > 30) warn(`CLAUDE.md tem ${lines} linhas (recomendado <= 30).`);
      else ok(`CLAUDE.md (${lines} linhas)`);
    }
  }

  // 4. trigger: always_on em .agent/rules/papel-planejador.md
  if (mode !== "claude") {
    const planejadorPath = path.join(targetRoot, ".agent", "rules", "papel-planejador.md");
    if (fs.existsSync(planejadorPath)) {
      if (hasFrontmatterKey(planejadorPath, "trigger")) ok(".agent/rules/papel-planejador.md possui trigger: always_on");
      else warn(".agent/rules/papel-planejador.md sem frontmatter trigger: always_on.");
    }
  }

  // 5. Frontmatter paths: em .claude/rules/dominio e .claude/rules/stacks
  for (const [root, sub] of [[".claude", "dominio"], [".claude", "stacks"], [".agent", "stacks"]]) {
    const dir = path.join(targetRoot, root, "rules", sub);
    if (!fs.existsSync(dir)) continue;
    const mdFiles = walkFiles(dir).filter((f) => f.full.endsWith(".md"));
    for (const f of mdFiles) {
      const rel = path.relative(targetRoot, f.full).replace(/\\/g, "/");
      if (hasFrontmatterKey(f.full, "paths")) ok(`${rel} possui frontmatter paths:`);
      else err(`${rel} NAO possui frontmatter paths: obrigatorio.`);
    }
  }

  // 6. Tamanho de .claude/rules/geral (always-on)
  const geralDir = path.join(targetRoot, ".claude", "rules", "geral");
  if (fs.existsSync(geralDir)) {
    let alwaysOnBytes = 0;
    let onDemandCount = 0;
    for (const f of walkFiles(geralDir)) {
      if (f.full.endsWith(".md") && hasFrontmatterKey(f.full, "paths")) {
        onDemandCount++;
      } else {
        alwaysOnBytes += fs.statSync(f.full).size;
      }
    }
    if (alwaysOnBytes > 8192) {
      warn(`.claude/rules/geral (always-on) soma ${alwaysOnBytes} bytes (limite recomendado: 8192 bytes).`);
    } else {
      ok(`.claude/rules/geral enxuto (always-on: ${alwaysOnBytes} bytes | sob demanda: ${onDemandCount} arquivo(s))`);
    }
  }

  // 7. Hooks .cjs + checagens anti-vibe-coding
  const hooksDir = path.join(targetRoot, ".claude", "hooks");
  if (mode !== "gemini") {
    if (!fs.existsSync(hooksDir)) {
      warn(".claude/hooks/ nao encontrado (rode ai-kit sync).");
    } else {
      for (const expected of REQUIRED_HOOKS) {
        const p = path.join(hooksDir, expected);
        if (fs.existsSync(p)) ok(`Hook .claude/hooks/${expected} presente`);
        else err(`Hook obrigatorio ausente: .claude/hooks/${expected}`);
      }
      for (const f of walkFiles(hooksDir)) {
        if (f.full.endsWith(".js")) {
          err(`Hook legado .js encontrado (${path.relative(targetRoot, f.full)}). Converta ou remova (use .cjs).`);
        }
      }
      const filterHook = path.join(hooksDir, "filtrar-saida-testes.cjs");
      if (fs.existsSync(filterHook)) {
        const rawHook = fs.readFileSync(filterHook, "utf8");
        const filterCode = stripJsComments(rawHook);
        if (/\bpermissionDecision\s*:\s*["']allow["']/.test(filterCode)) {
          // allow só é aceito condicionado a permissions.allow e sem casar permissions.deny/ask
          const guarded = /\(\s*["']allow["']\s*\)/.test(filterCode) && /\(\s*["']deny["']\s*\)/.test(filterCode) && /\bpermissions\b/.test(filterCode);
          if (guarded) ok("filtrar-saida-testes.cjs: allow condicionado a permissions.allow (e sem deny/ask)");
          else err("filtrar-saida-testes.cjs usa permissionDecision: 'allow' sem checar permissions.allow/deny (risco de bypass). Rode ai-kit sync.");
        } else {
          ok("filtrar-saida-testes.cjs endurecido (sem bypass de auto-allow)");
        }
      }
    }

    // 7b. Blindagem do settings.json
    const settingsPath = path.join(targetRoot, ".claude", "settings.json");
    if (fs.existsSync(settingsPath)) {
      try {
        const rawSettings = fs.readFileSync(settingsPath, "utf8");
        if (/"matcher"\s*:\s*"\*"/.test(rawSettings)) {
          err('settings.json usa "matcher": "*" (regex invalida no Claude Code; use ".*"). Rode ai-kit sync.');
        } else {
          ok('settings.json com matchers regex validos (".*")');
        }
        const st = JSON.parse(rawSettings);
        const pct = Number(st?.env?.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE || 0);
        if (pct > 0 && pct < 40) {
          warn(`settings.json usa CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=${pct} (muito agressivo; recomendado >= 50).`);
        } else {
          ok(`settings.json autocompact equilibrado (${pct || "padrao"}%)`);
        }
        const allow = st?.permissions?.allow || [];
        if (allow.includes("Bash(pnpm -C *)") || allow.includes("Bash(pnpm --filter *)")) {
          warn("settings.json possui wildcard aberto de pnpm (-C * / --filter *). Rode ai-kit sync.");
        } else {
          ok("settings.json sem wildcards abertos de pnpm");
        }
        if (mode === "multi-ia") {
          const guard = [...(st?.permissions?.deny || []), ...(st?.permissions?.ask || [])];
          if (!guard.includes("Write(**/openspec/changes/*/design.md)")) {
            warn("settings.json em multi-ia nao protege Write() em design.md/specs. Rode ai-kit sync.");
          } else {
            ok("settings.json pede aprovacao para Edit/Write/MultiEdit em artefatos de spec (multi-ia)");
          }
        }
      } catch (e) {
        err(`settings.json invalido: ${e.message}`);
      }
    }
  }

  // 8. .gitignore cobre .env e .tmp
  const gitignorePath = path.join(targetRoot, ".gitignore");
  if (!fs.existsSync(gitignorePath)) {
    warn(".gitignore nao encontrado na raiz (adicione .env e .tmp/).");
  } else {
    const gi = fs.readFileSync(gitignorePath, "utf8");
    const hasEnv = /(^|\r?\n)\s*\.env(\b|\.|\/|\*|$)/m.test(gi);
    const hasTmp = /(^|\r?\n)\s*\.tmp(\/|\r?\n|$)/m.test(gi);
    if (hasEnv) ok(".gitignore protege .env");
    else warn(".gitignore nao lista .env.");
    if (hasTmp) ok(".gitignore ignora .tmp/ (sandbox de homologacao)");
    else warn(".gitignore nao lista .tmp/ (adicione .tmp/ para a sandbox de homologacao).");
    if (/(^|\r?\n)\s*\/?\.worktrees(\/|\r?\n|$)/m.test(gi)) ok(".gitignore ignora .worktrees/ (worktrees do worker)");
    else warn(".gitignore nao lista .worktrees/ (adicione .worktrees/ para nao versionar as worktrees do worker).");
  }

  // 9. Frontmatter de Tier/Esforco/Fallback em todas as skills
  for (const skillsRoot of [path.join(targetRoot, ".agent", "skills"), path.join(targetRoot, ".claude", "skills")]) {
    if (!fs.existsSync(skillsRoot)) continue;
    const skillFiles = walkFiles(skillsRoot).filter((f) => path.basename(f.full) === "SKILL.md");
    for (const f of skillFiles) {
      const rel = path.relative(targetRoot, f.full).replace(/\\/g, "/");
      const missing = ["tier_ideal", "esforco_ideal", "fallback_cota"].filter((k) => !hasFrontmatterKey(f.full, k));
      if (missing.length === 0) ok(`Skill ${rel} (tier/esforco/fallback OK)`);
      else warn(`Skill ${rel} sem metadados: ${missing.join(", ")}`);
    }
  }

  // 10. Redundancias proibidas
  const retiredPaths = [
    ".claude/commands/opsx/apply.md",
    ".claude/skills/openspec-apply-change"
  ];
  for (const r of retiredPaths) {
    if (fs.existsSync(path.join(targetRoot, r))) {
      err(`Arquivo/pasta redundante do padrao legado ainda existe: ${r}`);
    }
  }

  const workflowsDir = path.join(targetRoot, ".agent", "workflows");
  if (fs.existsSync(workflowsDir)) {
    const legacyWf = walkFiles(workflowsDir).filter((f) => path.basename(f.full).startsWith("opsx-"));
    for (const wf of legacyWf) {
      err(`Workflow espelhado redundante encontrado: ${path.relative(targetRoot, wf.full).replace(/\\/g, "/")}`);
    }
  }

  for (const skillsRoot of [path.join(targetRoot, ".agent", "skills"), path.join(targetRoot, ".claude", "skills")]) {
    if (!fs.existsSync(skillsRoot)) continue;
    for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith("mapa-")) {
        err(`Skill mapa-* duplicada encontrada em ${path.relative(targetRoot, path.join(skillsRoot, entry.name)).replace(/\\/g, "/")} (consolide em APPLICATION_MAP.md).`);
      }
    }
  }

  // 11. Antes da change: cobertura mensuravel e passos das skills que as permissoes impedem
  if (cfg.exists && !cfg.parseError) {
    const coverage = coverageWarnings(targetRoot, cfg);
    for (const w of coverage) warn(w);
    if (coverage.length === 0) ok("Cobertura: comando e coletor conferidos");
    if (mode !== "gemini" && fs.existsSync(path.join(targetRoot, ".claude", "settings.json"))) {
      let blocked = [];
      try { blocked = permissionWarnings(targetRoot, cfg); } catch (e) { blocked = [`permissoes nao conferidas: ${e.message}`]; }
      for (const w of blocked) warn(w);
      if (blocked.length === 0) ok("Permissoes: passos exigidos pelas skills estao liberados");
    }
  }

  // 12. Drift: lock do último sync x disco x core
  if (opts.drift) {
    try {
      const drift = computeDrift(targetRoot, opts, cfg);
      if (!drift.hasLock) warn(`${LOCK_REL} ausente (rode ai-kit sync para gerar o lock).`);
      if (drift.items.length === 0) ok("Drift: arquivos gerenciados identicos ao core");
      for (const item of drift.items) err(`Drift: ${item}`);
    } catch (e) {
      err(`Drift nao calculado: ${e.message}`);
    }
  }

  console.log(`\nResultado doctor: ${errors} erro(s), ${warns} aviso(s).`);
  if (errors > 0 || (opts.strict && warns > 0)) {
    process.exit(1);
  }
}

function runTelemetry(opts) {
  const targetRoot = path.resolve(opts.target);
  const data = collectTelemetry(targetRoot);

  if (opts.json) {
    console.log(JSON.stringify(data, null, 2));
    if (!data.isGit || !data.testIntegrity.ok) process.exit(1);
    return;
  }

  if (!data.isGit) {
    console.error(`[ERRO] ${data.error}`);
    process.exit(1);
  }

  console.log(`\nai-kit telemetry -> ${targetRoot}`);
  console.log(`  Branch / HEAD:     ${data.branch} @ ${data.head}`);
  console.log(`  Diff_Hash:         ${data.diffHash}`);
  console.log(`  Arquivos tocados:  ${data.dirtyCount}`);
  console.log(`  Suites_hint:       ${data.suitesHint.length ? data.suitesHint.join(", ") : "nenhuma"}`);
  console.log(`  Sensitive_touched: ${data.sensitiveTouched.length ? data.sensitiveTouched.join(", ") : "nenhum"}`);
  console.log(`  Risco sugerido:    ${data.riskEscalation}`);
  console.log(`  Test_integrity:    ${data.testIntegrity.ok ? "OK" : "ALERTA"} (assertions +${data.testIntegrity.addedAssertions}/-${data.testIntegrity.removedAssertions})`);
  if (data.testIntegrity.alerts.length) {
    for (const a of data.testIntegrity.alerts) {
      console.log(`    [ALERTA] ${a}`);
    }
  }
  console.log("\nDiff Stat:");
  console.log(data.diffStat.split("\n").map((l) => `  ${l}`).join("\n"));
  console.log("");

  if (!data.testIntegrity.ok) process.exit(1);
}

function runLintDiff(opts) {
  const targetRoot = path.resolve(opts.target);
  let findings;
  try {
    findings = lintDiff(targetRoot, KIT_ROOT);
  } catch (e) {
    console.error(`[ERRO] ${e.message}`);
    process.exit(1);
  }
  const blocking = findings.some((f) => f.nivel === "block");
  if (opts.json) {
    console.log(JSON.stringify({ ok: !blocking, findings }, null, 2));
  } else if (findings.length === 0) {
    console.log("ai-kit lint-diff: nenhum achado nas linhas adicionadas.");
  } else {
    for (const f of findings) {
      console.log(`[${f.nivel === "block" ? "BLOCK" : "WARN"}] ${f.arquivo}:${f.linha} ${f.mensagem}`);
    }
  }
  if (blocking) process.exit(1);
}

function runListStacks() {
  console.log("Stack Packs disponiveis:");
  for (const s of listAvailableStacks()) {
    const files = walkFiles(path.join(STACKS_DIR, s));
    const bytes = files.reduce((acc, f) => acc + fs.statSync(f.full).size, 0);
    const estTokens = Math.ceil(bytes / 4);
    console.log(`  - ${s.padEnd(14)} (${files.length} arquivo(s), ~${estTokens} tokens)`);
  }
}

function main() {
  if (process.argv[2] === "worker") {
    const worker = require("./worker/index.cjs");
    worker.runWorkerCommand(process.argv.slice(3)).catch((err) => {
      console.error("Erro no worker:", err.message);
      process.exit(1);
    });
    return;
  }
  if (process.argv[2] === "start") {
    require("./lib/close.cjs").runStartCli(process.argv.slice(3));
    return;
  }
  if (process.argv[2] === "coverage") {
    require("./lib/coverage.cjs").runCoverageCli(process.argv.slice(3));
    return;
  }
  if (process.argv[2] === "close") {
    require("./lib/close.cjs").runCloseCli(process.argv.slice(3), { parseProjectYaml });
    return;
  }
  const { cmd, opts } = parseArgs(process.argv);
  if (opts.help || !cmd) {
    printHelp();
    process.exit(0);
  }
  if (cmd === "sync") {
    runSync(opts);
  } else if (cmd === "doctor") {
    runDoctor(opts);
  } else if (cmd === "telemetry") {
    runTelemetry(opts);
  } else if (cmd === "lint-diff") {
    runLintDiff(opts);
  } else if (cmd === "list-stacks") {
    runListStacks();
  } else if (cmd === "studio") {
    const studio = require("./ai-kit-studio.cjs");
    studio.startStudio({ port: opts.port, noOpen: opts.noOpen });
  } else {
    console.error(`Comando desconhecido: "${cmd}"`);
    printHelp();
    process.exit(1);
  }
}

module.exports = { collectTelemetry, listAvailableStacks, parseProjectYaml };

if (require.main === module) {
  main();
}
