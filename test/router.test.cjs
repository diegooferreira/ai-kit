"use strict";

const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { ROOT, tmpDir, rmDir, write } = require("./helpers.cjs");
const router = require(path.join(ROOT, "bin", "worker", "router.cjs"));
const { decideNext } = router;

const APLICAR = { stage: "04-aplicar", next: { stage: "05-homologar", ia: "agy", skill: "homologar-change" } };
const H = (over) => ({
  change: "x", stage: "02-propor", status: "EM_ANDAMENTO", gate: "none",
  next: { stage: "03-revisar", ia: "agy", skill: "revisar-proposta" },
  risk: "low", approved: "no", attempts: { apply_fix: 0 }, ...over
});

test("decideNext: handoff ausente ou stage inválido bloqueia", () => {
  assert.strictEqual(decideNext(null, {}).gate, "blocked");
  assert.strictEqual(decideNext({ stage: "99-x" }, {}).gate, "blocked");
});

test("decideNext: 06-concluir é done; BLOQUEADA é blocked", () => {
  assert.strictEqual(decideNext(H({ stage: "06-concluir" }), {}).gate, "done");
  assert.strictEqual(decideNext(H({ status: "BLOQUEADA" }), {}).gate, "blocked");
});

test("decideNext: EM_ANDAMENTO retoma a própria etapa", () => {
  const d = decideNext(H({ stage: "02-propor" }), {});
  assert.strictEqual(d.skill, "openspec-propose");
  assert.strictEqual(d.resume, true);
});

test("decideNext: aplicar sem aprovação para no gate de aprovação", () => {
  const h = H({ ...APLICAR, status: "EM_ANDAMENTO" });
  assert.strictEqual(decideNext(h, {}, { approved: "no" }).gate, "approval");
  assert.strictEqual(decideNext(h, {}, { approved: "telegram" }).gate, "approval");
  const h2 = { ...h, approved: "telegram" };
  assert.strictEqual(decideNext(h2, {}, { approved: "telegram" }).skill, "aplicar-change");
});

test("decideNext: aprovação gravada só no handoff não basta (IA pode editar)", () => {
  const h = H({ ...APLICAR, approved: "telegram" });
  assert.strictEqual(decideNext(h, {}, { approved: "no" }).gate, "approval");
});

test("decideNext: risco alto exige aprovação no PC", () => {
  const h = H({ ...APLICAR, approved: "telegram", risk: "high" });
  assert.strictEqual(decideNext(h, {}, { approved: "telegram" }).gate, "approval_pc");
  const ok = { ...h, approved: "pc" };
  assert.strictEqual(decideNext(ok, {}, { approved: "pc" }).skill, "aplicar-change");
});

test("decideNext: risco inválido falha fechado em high", () => {
  assert.strictEqual(router.effectiveRisk("low", "banana"), "high");
  assert.strictEqual(router.effectiveRisk("low", "medium"), "medium");
  assert.strictEqual(router.effectiveRisk(), "medium");
});

test("decideNext: AGUARDANDO_HUMANO por etapa", () => {
  assert.strictEqual(decideNext(H({ stage: "01-explorar", status: "AGUARDANDO_HUMANO" }), {}).gate, "explore");
  assert.strictEqual(decideNext(H({ stage: "03-revisar", status: "AGUARDANDO_HUMANO" }), {}).gate, "approval");
  assert.strictEqual(decideNext(H({ stage: "03-revisar", status: "AGUARDANDO_HUMANO", risk: "high" }), {}).gate, "approval_pc");
  assert.strictEqual(decideNext(H({ stage: "05-homologar", status: "AGUARDANDO_HUMANO" }), {}).gate, "human_validation");
  assert.strictEqual(decideNext(H({ stage: "04-aplicar", status: "AGUARDANDO_HUMANO" }), {}).gate, "blocked");
});

test("decideNext: HOMOLOGADO fecha via telegram, ou para em pc/risco alto/gate humano", () => {
  const h = H({ stage: "05-homologar", status: "HOMOLOGADO" });
  assert.strictEqual(decideNext(h, { close: "telegram" }).skill, "concluir-change");
  assert.strictEqual(decideNext(h, { close: "pc" }).gate, "close_pc");
  assert.strictEqual(decideNext({ ...h, risk: "high" }, { close: "telegram" }).gate, "close_pc");
  assert.strictEqual(decideNext({ ...h, gate: "human" }, { close: "telegram" }).gate, "human_validation");
});

test("decideNext: regressão para aplicar respeita circuit breaker max_auto_fix", () => {
  const base = H({
    stage: "05-homologar", approved: "telegram",
    next: { stage: "04-aplicar", ia: "claude", skill: "aplicar-change" }
  });
  const run = { approved: "telegram" };
  const first = decideNext(base, { max_auto_fix: 1 }, run);
  assert.strictEqual(first.skill, "aplicar-change");
  assert.strictEqual(first.fix, "apply_fix");
  const esgotado = decideNext({ ...base, attempts: { apply_fix: 1 } }, { max_auto_fix: 1 }, run);
  assert.strictEqual(esgotado.gate, "blocked");
  assert.strictEqual(decideNext(base, { max_auto_fix: 0 }, run).gate, "blocked");
  assert.strictEqual(esgotado.breaker, true);
  // Handoff zerado pela IA não reinicia o contador guardado pelo worker
  assert.strictEqual(decideNext(base, { max_auto_fix: 1 }, { ...run, attempts: { apply_fix: 1 } }).breaker, true);
});

test("decideNext: ajuste da proposta nunca é automático; next.ia humano para", () => {
  const rev = H({ stage: "03-revisar", status: "PRONTO", next: { stage: "02-propor", ia: "agy", skill: "openspec-update-change" } });
  assert.strictEqual(decideNext(rev, { max_auto_fix: 3 }).gate, "approval");
  assert.strictEqual(decideNext({ ...rev, risk: "high" }, { max_auto_fix: 3 }).gate, "approval_pc");
  const aguardando = H({ stage: "03-revisar", status: "AGUARDANDO_HUMANO", gate: "human", next: { stage: "02-propor", ia: "humano", skill: "openspec-update-change" } });
  assert.strictEqual(decideNext(aguardando, {}).gate, "approval");
  const humano = H({ stage: "02-propor", status: "PRONTO", next: { stage: "03-revisar", ia: "humano", skill: "revisar-proposta" } });
  assert.strictEqual(decideNext(humano, {}).gate, "blocked");
});

test("decideNext: regressão que não é para aplicar é bloqueada", () => {
  const h = H({ stage: "03-revisar", next: { stage: "01-explorar", ia: "agy", skill: "openspec-explore" } });
  assert.strictEqual(decideNext(h, {}).gate, "blocked");
});

test("normalizeAutomation: defaults e valores inválidos", () => {
  assert.deepStrictEqual(router.normalizeAutomation(null), router.AUTOMATION_DEFAULTS);
  const n = router.normalizeAutomation({ explore: "auto", close: "pc", max_auto_fix: "3", resume_on_quota: "false" });
  assert.deepStrictEqual(n, { explore: "auto", close: "pc", max_auto_fix: 3, resume_on_quota: false });
  assert.strictEqual(router.normalizeAutomation({ max_auto_fix: -1 }).max_auto_fix, 1);
});

test("parseFrontmatter e patchHandoffFrontmatter", () => {
  const dir = tmpDir("router");
  try {
    const f = path.join(dir, "handoff.md");
    write(f, "---\nchange: x\nstage: 02-propor\nstatus: EM_ANDAMENTO\nnext: { stage: 03-revisar, ia: agy, skill: revisar-proposta }\nattempts: { apply_fix: 0 }\n---\n## Corpo\n");
    const fm = router.readHandoffFrontmatter(f);
    assert.strictEqual(fm.stage, "02-propor");
    assert.deepStrictEqual(fm.next, { stage: "03-revisar", ia: "agy", skill: "revisar-proposta" });
    router.patchHandoffFrontmatter(f, { status: "PRONTO", attempts: { apply_fix: 1 }, approved: "telegram", next: { ia: "claude" } });
    const after = router.readHandoffFrontmatter(f);
    assert.strictEqual(after.status, "PRONTO");
    assert.strictEqual(after.approved, "telegram");
    assert.strictEqual(String(after.attempts.apply_fix), "1");
    // Mapa parcial faz merge: preserva as chaves não informadas.
    assert.deepStrictEqual(after.next, { stage: "03-revisar", ia: "claude", skill: "revisar-proposta" });
  } finally { rmDir(dir); }
});
