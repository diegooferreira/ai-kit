#!/usr/bin/env node
"use strict";

// Roteador por handoff (contratos.md §1): o worker lê só o frontmatter de handoff.md para decidir o próximo passo.
// Funções puras, exceto a leitura/gravação do próprio handoff.md em disco (sem I/O de rede).

const fs = require("fs");

const STAGES = ["01-explorar", "02-propor", "03-revisar", "04-aplicar", "05-homologar", "06-concluir"];

// Skill canônica → ação do worker, IA dona e stage. A IA vem daqui, não do handoff (o caminho da skill depende dela).
const SKILLS = {
  "openspec-explore": { action: "explore", ia: "agy", stage: "01-explorar" },
  "openspec-propose": { action: "propose", ia: "agy", stage: "02-propor" },
  "openspec-update-change": { action: "update", ia: "agy", stage: "02-propor" },
  "revisar-proposta": { action: "review", ia: "agy", stage: "03-revisar" },
  "aplicar-change": { action: "apply", ia: "claude", stage: "04-aplicar" },
  "homologar-change": { action: "homologar", ia: "agy", stage: "05-homologar" },
  "concluir-change": { action: "close", ia: "agy", stage: "06-concluir" }
};

const STAGE_SKILL = {
  "01-explorar": "openspec-explore",
  "02-propor": "openspec-propose",
  "03-revisar": "revisar-proposta",
  "04-aplicar": "aplicar-change",
  "05-homologar": "homologar-change",
  "06-concluir": "concluir-change"
};

const AUTOMATION_DEFAULTS = { explore: "ask", max_auto_fix: 1, close: "telegram", resume_on_quota: true };

const RISK_RANK = { low: 0, medium: 1, high: 2 };

function stripComment(value) {
  let quote = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "\"" || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trim();
    }
  }
  return value.trim();
}

function unquote(v) {
  const s = String(v).trim();
  if ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  return s;
}

function parseScalarOrMap(raw) {
  const v = stripComment(raw);
  if (v.startsWith("{") && v.endsWith("}")) {
    const obj = {};
    for (const part of v.slice(1, -1).split(",")) {
      const m = part.match(/^\s*([A-Za-z0-9_-]+)\s*:\s*(.*?)\s*$/);
      if (m) obj[m[1]] = unquote(m[2]);
    }
    return obj;
  }
  return unquote(v);
}

function parseFrontmatter(text) {
  const m = String(text || "").match(/^﻿?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (kv) fm[kv[1]] = parseScalarOrMap(kv[2]);
  }
  return fm;
}

function readHandoffFrontmatter(filePath) {
  try {
    return parseFrontmatter(fs.readFileSync(filePath, "utf8"));
  } catch (_) {
    return null;
  }
}

function formatValue(v) {
  if (v && typeof v === "object") {
    return `{ ${Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(", ")} }`;
  }
  return String(v);
}

// Grava campos no frontmatter preservando ordem, comentários das demais linhas e o corpo do arquivo.
function patchHandoffFrontmatter(filePath, patch) {
  const raw = fs.readFileSync(filePath, "utf8");
  const m = raw.match(/^(﻿?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/);
  if (!m) return false;
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const current = parseFrontmatter(raw) || {};
  const pending = new Set(Object.keys(patch));
  const lines = m[2].split(/\r?\n/).map((line) => {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:/);
    if (!kv || !pending.has(kv[1])) return line;
    pending.delete(kv[1]);
    const val = patch[kv[1]];
    const merged = val && typeof val === "object" && current[kv[1]] && typeof current[kv[1]] === "object"
      ? { ...current[kv[1]], ...val }
      : val;
    return `${kv[1]}: ${formatValue(merged)}`;
  });
  for (const key of pending) lines.push(`${key}: ${formatValue(patch[key])}`);
  fs.writeFileSync(filePath, m[1] + lines.join(eol) + m[3] + raw.slice(m[0].length), "utf8");
  return true;
}

function normalizeAutomation(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  const n = Number.parseInt(a.max_auto_fix, 10);
  return {
    explore: a.explore === "auto" ? "auto" : AUTOMATION_DEFAULTS.explore,
    max_auto_fix: Number.isFinite(n) && n >= 0 ? n : AUTOMATION_DEFAULTS.max_auto_fix,
    close: a.close === "pc" ? "pc" : AUTOMATION_DEFAULTS.close,
    resume_on_quota: !(a.resume_on_quota === false || String(a.resume_on_quota).toLowerCase() === "false")
  };
}

// Risco monotônico: maior valor entre as fontes; valor fora da allowlist falha fechado em "high".
function effectiveRisk(...sources) {
  const cands = sources
    .map((x) => String(x || "").trim().toLowerCase())
    .filter(Boolean)
    .map((x) => (Object.prototype.hasOwnProperty.call(RISK_RANK, x) ? x : "high"));
  return cands.sort((a, b) => RISK_RANK[b] - RISK_RANK[a])[0] || "medium";
}

// Maior valor entre handoff e state.json do worker: a IA consegue zerar o handoff, não o state.json.
function attemptsOf(handoff, key, run) {
  const read = (src) => {
    const a = src && typeof src.attempts === "object" && src.attempts ? src.attempts : {};
    const n = Number.parseInt(a[key], 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  return Math.max(read(handoff), read(run));
}

function step(skill, extra = {}) {
  const s = SKILLS[skill];
  return { action: s.action, stage: s.stage, ia: s.ia, skill, ...extra };
}

function stop(gate, motivo) {
  return { stop: true, gate, motivo };
}

// Circuit breaker estourado: o worker grava `status: BLOQUEADA, gate: human` no handoff (contratos.md §3).
function breaker(motivo) {
  return { ...stop("blocked", motivo), breaker: true };
}

function approvalGate(risk) {
  return risk === "high"
    ? stop("approval_pc", "Proposta de risco ALTO aguardando aprovação no PC (ai-kit worker approve).")
    : stop("approval", "Proposta aguardando aprovação.");
}

// Exige a aprovação no handoff E no estado do worker (a IA consegue editar o handoff, não o state.json).
function isApproved(handoff, run, risk) {
  const approved = String((handoff && handoff.approved) || "no").toLowerCase();
  const byWorker = String((run && run.approved) || "no").toLowerCase();
  if (risk === "high") return approved === "pc" && byWorker === "pc";
  return ["telegram", "pc"].includes(approved) && ["telegram", "pc"].includes(byWorker);
}

function nextSkill(handoff) {
  const next = handoff && typeof handoff.next === "object" ? handoff.next : {};
  if (next.skill && SKILLS[next.skill]) return next.skill;
  if (next.stage && STAGE_SKILL[next.stage]) return STAGE_SKILL[next.stage];
  return null;
}

// Decide o próximo passo a partir do frontmatter. Retorna {action, stage, ia, skill[, fix]} ou {stop, gate, motivo}.
// gate: explore | approval | approval_pc | human_validation | close_pc | blocked | done
function decideNext(handoff, automation, run) {
  const auto = normalizeAutomation(automation);
  const r = run || {};
  if (!handoff || !handoff.stage) return stop("blocked", "handoff.md ausente ou sem stage.");
  const stage = String(handoff.stage).trim().toLowerCase();
  if (!STAGES.includes(stage)) return stop("blocked", `Stage desconhecido no handoff: ${handoff.stage}.`);

  const status = String(handoff.status || "").trim().toUpperCase();
  const gate = String(handoff.gate || "none").trim().toLowerCase();
  const risk = effectiveRisk(handoff.risk, r.risk);
  const maxFix = auto.max_auto_fix;

  if (stage === "06-concluir") return stop("done", "Change concluída.");
  if (status === "BLOQUEADA" || status === "BLOQUEADO") return stop("blocked", "Etapa marcou status BLOQUEADA no handoff.");

  if (status === "HOMOLOGADO") {
    if (gate !== "none") return stop("human_validation", "Homologação concluída — aguardando validação humana.");
    if (auto.close !== "telegram" || risk === "high") {
      return stop("close_pc", risk === "high" ? "Risco ALTO: feche no PC." : "automation.close = pc: feche no PC.");
    }
    return step("concluir-change");
  }

  if (status === "AGUARDANDO_HUMANO") {
    if (stage === "01-explorar") return stop("explore", "Exploração com dúvida bloqueante.");
    if (stage === "05-homologar") return stop("human_validation", "Checklist humano pendente na homologação.");
    if (stage === "03-revisar" || stage === "02-propor") return approvalGate(risk);
    return stop("blocked", `Status AGUARDANDO_HUMANO inesperado em ${stage}.`);
  }

  if (status === "EM_ANDAMENTO") {
    const skill = nextSkill(handoff);
    const target = skill ? SKILLS[skill].stage : null;
    // Regressão (homologação falhou → volta ao apply) segue `next` com circuit breaker.
    if (gate === "none" && target && STAGES.indexOf(target) < STAGES.indexOf(stage)) {
      if (skill !== "aplicar-change") return stop("blocked", `Regressão não suportada: ${stage} → ${target}.`);
      if (!isApproved(handoff, r, risk)) return approvalGate(risk);
      if (attemptsOf(handoff, "apply_fix", r) >= maxFix) {
        return breaker(`Limite de autocorreção do apply atingido (${maxFix}).`);
      }
      return step(skill, { fix: "apply_fix" });
    }
    // Etapa interrompida: retoma a própria etapa (a skill continua a partir do handoff).
    const own = STAGE_SKILL[stage];
    if (own === "aplicar-change" && !isApproved(handoff, r, risk)) return approvalGate(risk);
    return step(own, { resume: true });
  }

  if (status !== "PRONTO") return stop("blocked", `Status desconhecido no handoff: ${handoff.status || "(vazio)"}.`);
  if (gate !== "none") {
    if (stage === "01-explorar") return stop("explore", "Exploração aguardando o usuário.");
    if (stage === "03-revisar") return approvalGate(risk);
    return stop("blocked", `gate: ${gate} em ${stage}.`);
  }

  if (stage === "01-explorar" && auto.explore !== "auto") return stop("explore", "automation.explore = ask.");

  const next = handoff && typeof handoff.next === "object" ? handoff.next : {};
  if (String(next.ia || "").trim().toLowerCase() === "humano") {
    return stop("blocked", `next.ia = humano em ${stage}: etapa reservada ao usuário.`);
  }

  const skill = nextSkill(handoff);
  if (!skill) return stop("blocked", `Handoff sem next válido em ${stage}.`);

  if (skill === "openspec-update-change") {
    if (attemptsOf(handoff, "propose_fix", r) >= maxFix) {
      return breaker(`Revisão com bloqueantes após ${maxFix} correção(ões) automática(s) — decisão humana.`);
    }
    return step(skill, { fix: "propose_fix" });
  }

  if (skill === "aplicar-change" && !isApproved(handoff, r, risk)) return approvalGate(risk);

  if (skill === "concluir-change") {
    return stop("human_validation", "Conclusão exige validação humana da homologação.");
  }

  return step(skill);
}

module.exports = {
  STAGES,
  SKILLS,
  AUTOMATION_DEFAULTS,
  parseFrontmatter,
  readHandoffFrontmatter,
  patchHandoffFrontmatter,
  normalizeAutomation,
  effectiveRisk,
  decideNext
};
