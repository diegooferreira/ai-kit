#!/usr/bin/env node
"use strict";

// Roteador por handoff: funções puras, sem I/O de rede.
// Contrato: docs/refactor-v2.3/contratos.md

const fs = require("fs");

const STAGES = [
  "01-explorar",
  "02-propor",
  "03-revisar",
  "04-aplicar",
  "05-homologar",
  "06-concluir"
];

const AUTOMATION_DEFAULTS = {
  explore: "ask",
  max_auto_fix: 1,
  close: "telegram",
  resume_on_quota: true
};

function unquote(s) {
  return String(s == null ? "" : s).trim().replace(/^["']|["']$/g, "");
}

function parseInline(value) {
  const v = String(value || "").trim();
  const m = v.match(/^\{(.*)\}$/);
  if (!m) return unquote(v);
  const out = {};
  for (const part of m[1].split(",")) {
    const kv = part.match(/^\s*([a-zA-Z0-9_]+)\s*:\s*(.*)$/);
    if (kv) out[kv[1]] = unquote(kv[2]);
  }
  return out;
}

// Parser simples do bloco `---` inicial. Retorna null se não houver frontmatter.
function parseFrontmatterText(raw) {
  const m = String(raw || "").match(/^﻿?---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const cleaned = line.replace(/\s+#.*$/, "");
    const kv = cleaned.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
    if (!kv) continue;
    fm[kv[1]] = parseInline(kv[2]);
  }
  if (fm.attempts && typeof fm.attempts === "object") {
    fm.attempts = {
      propose_fix: Number(fm.attempts.propose_fix) || 0,
      apply_fix: Number(fm.attempts.apply_fix) || 0
    };
  } else {
    fm.attempts = { propose_fix: 0, apply_fix: 0 };
  }
  if (!fm.next || typeof fm.next !== "object") fm.next = {};
  return fm;
}

function readHandoffFrontmatter(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return parseFrontmatterText(fs.readFileSync(filePath, "utf8"));
}

// Atualiza chaves do frontmatter preservando o restante do arquivo.
// patch: { status, gate, approved, risk, diff_hash, next: {stage, ia, skill}, attempts: {propose_fix, apply_fix} }
function formatValue(key, val) {
  if (key === "next") {
    const n = val || {};
    return `{ stage: ${n.stage || "-"}, ia: ${n.ia || "-"}, skill: ${n.skill || "-"} }`;
  }
  if (key === "attempts") {
    const a = val || {};
    return `{ propose_fix: ${Number(a.propose_fix) || 0}, apply_fix: ${Number(a.apply_fix) || 0} }`;
  }
  return String(val);
}

function patchHandoffFrontmatter(filePath, patch) {
  if (!fs.existsSync(filePath)) return false;
  const raw = fs.readFileSync(filePath, "utf8");
  const m = raw.match(/^(﻿?---\r?\n)([\s\S]*?)(\r?\n---)/);
  if (!m) return false;
  const eol = m[1].includes("\r\n") ? "\r\n" : "\n";
  const lines = m[2].split(/\r?\n/);
  const pending = { ...patch };
  const out = lines.map((line) => {
    const kv = line.match(/^([a-zA-Z0-9_]+):/);
    if (kv && Object.prototype.hasOwnProperty.call(pending, kv[1])) {
      const key = kv[1];
      const val = pending[key];
      delete pending[key];
      return `${key}: ${formatValue(key, val)}`;
    }
    return line;
  });
  for (const [key, val] of Object.entries(pending)) out.push(`${key}: ${formatValue(key, val)}`);
  fs.writeFileSync(filePath, m[1] + out.join(eol) + m[3] + raw.slice(m[0].length), "utf8");
  return true;
}

function toBool(v, fallback) {
  if (v === undefined || v === null || v === "") return fallback;
  if (typeof v === "boolean") return v;
  return !/^(false|no|0|off)$/i.test(String(v).trim());
}

function normalizeAutomation(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  const maxFix = Number(a.max_auto_fix);
  return {
    explore: a.explore === "auto" ? "auto" : "ask",
    max_auto_fix: Number.isFinite(maxFix) && maxFix >= 0 ? maxFix : AUTOMATION_DEFAULTS.max_auto_fix,
    close: a.close === "pc" ? "pc" : "telegram",
    resume_on_quota: toBool(a.resume_on_quota, AUTOMATION_DEFAULTS.resume_on_quota)
  };
}

function stop(motivo, extra) {
  return { stop: true, motivo, ...(extra || {}) };
}

function run(stage, ia, skill, extra) {
  return { action: "run", stage, ia, skill, ...(extra || {}) };
}

function gate(kind, stage, motivo) {
  return { action: "gate", gate: kind, stage, motivo };
}

// handoff: frontmatter já parseado; automation: bruto ou normalizado; run: estado do worker
// (run.blockers = nº de bloqueantes da última revisão; run.qaFailed = homologação falhou por bug).
function decideNext(handoff, automationRaw, runState) {
  const auto = normalizeAutomation(automationRaw);
  const r = runState || {};
  if (!handoff) return stop("handoff.md ausente ou sem frontmatter");

  const stage = handoff.stage;
  if (!STAGES.includes(stage)) return stop(`stage desconhecido: ${stage || "(vazio)"}`);

  const status = handoff.status;
  const attempts = handoff.attempts || { propose_fix: 0, apply_fix: 0 };
  // Risco só sobe: vale o maior entre o handoff (gravável pelo agente) e o estado do worker.
  const rank = { low: 0, medium: 1, high: 2 };
  const risk = [handoff.risk, r.risk].filter((x) => x in rank).sort((a, b) => rank[b] - rank[a])[0] || "medium";
  const humanGate = handoff.gate === "human";

  if (stage === "05-homologar" && status === "BLOQUEADA" && r.qaFailed) {
    if (attempts.apply_fix < auto.max_auto_fix) {
      return run("04-aplicar", "claude", "aplicar-change", { fix: "apply" });
    }
    return stop("homologação falhou e max_auto_fix esgotado");
  }
  if (status === "BLOQUEADA") return stop("handoff BLOQUEADA");

  if (stage === "01-explorar") {
    if (humanGate || status === "AGUARDANDO_HUMANO") return gate("explore", "02-propor", "dúvida bloqueante na exploração");
    if (status !== "PRONTO") return stop(`exploração não pronta (${status})`);
    if (auto.explore === "auto") return run("02-propor", "agy", "openspec-propose");
    return gate("explore", "02-propor", "explore: ask");
  }

  if (stage === "02-propor") {
    if (status !== "PRONTO") return stop(`proposta não pronta (${status})`);
    return run("03-revisar", "agy", "revisar-proposta", { freshSession: true });
  }

  if (stage === "03-revisar") {
    if (status !== "PRONTO" && status !== "AGUARDANDO_HUMANO") return stop(`revisão não pronta (${status})`);
    // Aprovação vem do estado do worker (state.json), nunca do handoff.
    const approved = r.approvedBy || "no";
    if (approved === "pc" || (approved === "telegram" && risk !== "high")) {
      return run("04-aplicar", "claude", "aplicar-change");
    }
    const blockers = r.blockers == null ? 0 : Number(r.blockers);
    if (blockers > 0 && attempts.propose_fix < auto.max_auto_fix) {
      return run("02-propor", "agy", "openspec-update-change", { fix: "propose" });
    }
    if (blockers > 0) return gate("approval", "04-aplicar", "bloqueantes persistem após max_auto_fix");
    return gate("approval", "04-aplicar", risk === "high" ? "risco alto: aprovar no PC" : "aguardando aprovação");
  }

  if (stage === "04-aplicar") {
    const nextStage = handoff.next && handoff.next.stage;
    if (status === "PRONTO" && nextStage === "05-homologar") return run("05-homologar", "agy", "homologar-change");
    return stop(`aplicação não concluída (status=${status}, next=${nextStage || "-"})`);
  }

  if (stage === "05-homologar") {
    if (status === "AGUARDANDO_HUMANO" || status === "HOMOLOGADO") {
      return gate("close", "06-concluir", "itens humanos da homologação");
    }
    return stop(`homologação não concluída (${status})`);
  }

  return stop("change concluída", { done: true });
}

module.exports = {
  STAGES,
  AUTOMATION_DEFAULTS,
  normalizeAutomation,
  parseFrontmatterText,
  readHandoffFrontmatter,
  patchHandoffFrontmatter,
  decideNext
};
