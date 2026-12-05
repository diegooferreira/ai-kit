"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");
const { collectTelemetry } = require("./telemetry.cjs");

const VALID_TYPES = ["feat", "fix", "refactor", "docs", "test", "chore"];

class CloseError extends Error {}

function fail(msg) {
  throw new CloseError(msg);
}

function git(cwd, args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    const detail = e.stderr ? String(e.stderr).trim() : e.message;
    throw new CloseError(`git ${args.join(" ")} falhou em ${cwd}: ${detail}`);
  }
}

function gitOk(cwd, args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

function mainCheckout(cwd) {
  const out = git(cwd, ["worktree", "list", "--porcelain"]);
  const first = out.split(/\r?\n/).find((l) => l.startsWith("worktree "));
  if (!first) fail("Nao foi possivel resolver o checkout principal (git worktree list vazio).");
  return first.slice("worktree ".length).trim();
}

function mainBranchOf(mainRoot) {
  return git(mainRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
}

// Sem worktree, o checkout principal fica na propria feat/<change> (ai-kit start ou close interrompido):
// a branch principal precisa ser descoberta, nao lida do HEAD.
function baseBranchOf(mainRoot, change) {
  const atual = mainBranchOf(mainRoot);
  if (atual !== branchDaChange(change)) return atual;
  const candidatas = [
    gitOk(mainRoot, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).out.replace(/^origin\//, ""),
    gitOk(mainRoot, ["config", "init.defaultBranch"]).out,
    "main",
    "master"
  ];
  const base = candidatas.find((b) => b && gitOk(mainRoot, ["rev-parse", "--verify", "-q", `refs/heads/${b}`]).ok);
  if (!base) fail(`Nao foi possivel descobrir a branch principal. Integre ${atual} manualmente.`);
  return base;
}

// Pasta da change ja movida pelo openspec archive (com ou sem prefixo de data).
function archivedDirOf(workDir, change) {
  const root = path.join(workDir, "openspec", "changes", "archive");
  let nomes = [];
  try { nomes = fs.readdirSync(root); } catch (_) { return null; }
  const nome = nomes.filter((n) => n === change || n.replace(/^\d{4}-\d{2}-\d{2}-/, "") === change).sort().pop();
  return nome ? path.join(root, nome) : null;
}

// .tmp e .worktrees nunca entram no commit nem contam como sujeira, mesmo fora do .gitignore.
function pendencias(cwd) {
  return git(cwd, ["status", "--porcelain", "--", ".", ":(exclude).tmp", ":(exclude).worktrees"]);
}

// Executa um passo posterior ao archive; na falha, informa onde parou e como retomar.
function passo(nome, retomada, fn) {
  try {
    return fn();
  } catch (e) {
    if (!(e instanceof CloseError)) throw e;
    throw new CloseError(`${e.message}\nParou no passo "${nome}", com a change ja arquivada. ${retomada}`);
  }
}

function samePath(a, b) {
  const n = (p) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return n(a) === n(b);
}

function readIfExists(file) {
  try { return fs.readFileSync(file, "utf8"); } catch (_) { return null; }
}

function runShell(cmd, cwd) {
  const r = spawnSync(cmd, { cwd, shell: true, stdio: "inherit" });
  return r.status === 0;
}

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = {};
  if (!m) return fm;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_]+):\s*(.*?)\s*(?:#.*)?$/);
    if (kv) fm[kv[1]] = kv[2].trim();
  }
  return fm;
}

function proposalTitle(changeDir) {
  const text = readIfExists(path.join(changeDir, "proposal.md"));
  if (!text) return null;
  const h = text.match(/^#\s+(.+)$/m);
  if (!h) return null;
  return h[1].replace(/^(proposta|proposal|change)\s*[:\-—]\s*/i, "").trim() || null;
}

function hoje() {
  return new Date().toISOString().slice(0, 10);
}

// Trilha de aceites humanos em entrega.md (secao "Aceites humanos"), gravada pelo CLI, nunca pela IA.
function registrarAceite(texto, linha) {
  return /^##\s+Aceites humanos\s*$/m.test(texto)
    ? texto.replace(/^(##\s+Aceites humanos[ \t]*\r?\n)/m, `$1${linha}\n`)
    : `${texto.replace(/\s*$/, "")}\n\n## Aceites humanos\n${linha}\n`;
}

// Aceite humano do delta pos-homologacao: o CLI (nao a IA) regrava o Diff_Hash e deixa a trilha.
function aceitarDelta(file, entrega, antigo, novo, motivo) {
  const texto = entrega.replace(/^(\s*[-*]?\s*\**Diff_Hash\**\s*:\**\s*`?)[0-9a-f]{12}/im, `$1${novo}`);
  const linha = `- ${hoje()}: aceite humano do delta pos-homologacao (Diff_Hash ${antigo} -> ${novo}): ${motivo}`;
  fs.writeFileSync(file, registrarAceite(texto, linha), "utf8");
}

// Homologacao humana feita no PC (o fluxo nao depende do worker): o usuario declara que validou os
// itens HUMANO-*; o CLI grava HOMOLOGADO no handoff e a trilha em entrega.md (equivale ao botao do Telegram).
function homologarNoPc(changeDir, handoff, oQueValidou) {
  const linha = `- ${hoje()}: homologacao humana validada no PC: ${oQueValidou}`;
  let texto = handoff
    .replace(/^(status:[ \t]*)AGUARDANDO_HUMANO\b/m, "$1HOMOLOGADO")
    .replace(/^(gate:[ \t]*)human\b/m, "$1none");
  texto = `${texto.replace(/\s*$/, "")}\n${linha}\n`;
  fs.writeFileSync(path.join(changeDir, "handoff.md"), texto, "utf8");
  const entregaFile = path.join(changeDir, "entrega.md");
  fs.writeFileSync(entregaFile, registrarAceite(fs.readFileSync(entregaFile, "utf8"), linha), "utf8");
}

// Gates deterministicos, na ordem; o primeiro que falhar interrompe.
function runGates(ctx) {
  const { change, workDir, changeDir, cfg } = ctx;

  const entrega = readIfExists(path.join(changeDir, "entrega.md"));
  if (entrega === null) fail(`Gate 1: entrega.md ausente em ${changeDir}. Devolva ao /aplicar-change.`);
  if (!/^\s*[-*]?\s*\**Status\**\s*:\**\s*pronta para arquivar\b/im.test(entrega)) {
    fail("Gate 1: entrega.md sem 'Status: pronta para arquivar'. Devolva ao /aplicar-change.");
  }

  const hashMatch = entrega.match(/^\s*[-*]?\s*\**Diff_Hash\**\s*:\**\s*`?([0-9a-f]{12})`?/im);
  if (!hashMatch) fail("Gate 2: entrega.md sem Diff_Hash (12 hex).");
  const tel = collectTelemetry(workDir);
  if (!tel.isGit) fail(`Gate 2: ${tel.error}`);
  const homologado = hashMatch[1];
  if (tel.diffHash !== homologado && tel.diffHashLegacy !== homologado) {
    if (!ctx.aceitarDiff) {
      fail(`Gate 2: Diff_Hash divergente (entrega.md=${homologado}, atual=${tel.diffHash}). O codigo mudou apos o ultimo teste; revalide.\n`
        + `Se o usuario autorizar o delta, rode de novo com --aceitar-diff "<motivo>" (registra o aceite em entrega.md).`);
    }
    aceitarDelta(path.join(changeDir, "entrega.md"), entrega, homologado, tel.diffHash, ctx.aceitarDiff);
    console.warn(`AVISO: Diff_Hash divergente aceito pelo usuario (${homologado} -> ${tel.diffHash}): ${ctx.aceitarDiff}`);
  }
  if (!tel.testIntegrity.ok) fail(`Gate 2: Test_integrity com alerta: ${tel.testIntegrity.alerts.join("; ")}`);

  const tasks = readIfExists(path.join(changeDir, "tasks.md"));
  if (tasks === null) fail("Gate 3: tasks.md ausente.");
  const open = tasks.split(/\r?\n/).filter((l) => /^\s*[-*]\s*\[ \]/.test(l));
  if (open.length) fail(`Gate 3: tasks.md com ${open.length} item(ns) abertos:\n${open.slice(0, 5).join("\n")}`);

  const handoff = readIfExists(path.join(changeDir, "handoff.md"));
  if (handoff === null) fail("Gate 4: handoff.md ausente.");
  const status = parseFrontmatter(handoff).status;
  if (status === "AGUARDANDO_HUMANO" && ctx.homologacaoHumana) {
    homologarNoPc(changeDir, handoff, ctx.homologacaoHumana);
    console.warn(`AVISO: homologacao humana registrada pelo usuario no PC: ${ctx.homologacaoHumana}`);
  } else if (status === "AGUARDANDO_HUMANO") {
    fail("Gate 4: handoff AGUARDANDO_HUMANO (itens humanos da homologacao pendentes).\n"
      + `Depois que o usuario validar os itens, rode de novo com --homologacao-humana "<o que foi validado>" (registra em handoff.md e entrega.md).`);
  } else if (status !== "HOMOLOGADO") {
    fail(`Gate 4: handoff status '${status || "?"}', esperado HOMOLOGADO.`);
  }

  if (ctx.arquivada) {
    console.warn("AVISO: change ja arquivada; gate 5 (validate) pulado.");
  } else if (ctx.hasOpenspec) {
    if (!runShell(`openspec validate ${change} --strict`, workDir)) fail("Gate 5: openspec validate --strict falhou.");
  } else {
    console.warn("AVISO: CLI openspec nao encontrado; gate 5 (validate) pulado.");
  }

  const sanity = cfg.commands && cfg.commands.sanity_build;
  if (sanity) {
    if (!runShell(sanity, workDir)) fail("Gate 6: commands.sanity_build falhou.");
  }
  return tel;
}

function branchDaChange(change) {
  return `feat/${change}`;
}

function criarBranchDaChange(workDir, change) {
  const nome = branchDaChange(change);
  if (gitOk(workDir, ["rev-parse", "--verify", "-q", `refs/heads/${nome}`]).ok) {
    fail(`A branch ${nome} ja existe e ha alteracoes na branch principal. Integre manualmente (git switch ${nome}) e rode de novo.`);
  }
  git(workDir, ["switch", "-c", nome]);
  return nome;
}

// ai-kit start <change>: garante uma branch dedicada antes de editar qualquer arquivo da change.
function runStart(change, opts) {
  if (!change || !/^[a-z0-9][a-z0-9-]*$/.test(change)) fail("Uso: ai-kit start <change> [--target <dir>]");
  const workDir = path.resolve(opts.target || ".");
  const mainRoot = mainCheckout(workDir);
  const branch = git(workDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const mainBranch = mainBranchOf(mainRoot);
  const nome = branchDaChange(change);
  if (!samePath(mainRoot, workDir) || branch !== mainBranch) {
    console.log(`Branch dedicada ja ativa: ${branch}${branch === nome ? "" : ` (esperada ${nome}; mantida)`}.`);
    return { branch, created: false };
  }
  if (gitOk(workDir, ["rev-parse", "--verify", "-q", `refs/heads/${nome}`]).ok) {
    const sw = gitOk(workDir, ["switch", nome]);
    if (!sw.ok) fail(`Nao foi possivel trocar para ${nome}: ${sw.err}`);
    console.log(`Branch ${nome} retomada.`);
    return { branch: nome, created: false };
  }
  git(workDir, ["switch", "-c", nome]);
  console.log(`Branch ${nome} criada a partir de ${mainBranch}.`);
  return { branch: nome, created: true };
}

function hasCommand(name) {
  const r = spawnSync(`${name} --version`, { shell: true, stdio: "ignore" });
  return r.status === 0;
}

function runClose(change, opts, deps) {
  if (!change || !/^[a-z0-9][a-z0-9-]*$/.test(change)) fail("Uso: ai-kit close <change> [--target <dir>] [--type <tipo>] [--message <resumo>]");
  const type = opts.type || null;
  if (type && !VALID_TYPES.includes(type)) fail(`--type invalido: ${type} (use ${VALID_TYPES.join("|")})`);

  const workDir = path.resolve(opts.target || ".");
  if (!fs.existsSync(workDir)) fail(`Diretorio alvo inexistente: ${workDir}`);
  const activeDir = path.join(workDir, "openspec", "changes", change);
  const arquivada = !fs.existsSync(activeDir);
  const changeDir = arquivada ? archivedDirOf(workDir, change) : activeDir;
  if (!changeDir) fail(`Change nao encontrada: ${activeDir}`);

  const cfg = deps.parseProjectYaml(path.join(workDir, ".ai", "project.yaml"));
  const hasOpenspec = opts.hasOpenspec !== undefined ? opts.hasOpenspec : hasCommand("openspec");

  const mainRoot = mainCheckout(workDir);
  const inWorktree = !samePath(mainRoot, workDir);
  const mainBranch = baseBranchOf(mainRoot, change);
  let branch = git(workDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const naMain = !inWorktree && branch === mainBranch;

  // Retomada: change arquivada por um close interrompido, antes ou depois do commit.
  let commitFeito = false;
  if (arquivada) {
    const rel = path.relative(workDir, changeDir).replace(/\\/g, "/");
    if (git(workDir, ["ls-tree", "-r", "--name-only", "HEAD", "--", rel])) {
      if (branch === mainBranch) fail(`Change ${change} ja esta arquivada e commitada em ${mainBranch}; nada a retomar.`);
      // So o commit gerado pelo proprio close dispensa os gates; qualquer coisa depois dele nao foi homologada.
      if (!git(workDir, ["log", "-1", "--format=%s"]).includes(`: [${change}] `) || pendencias(workDir)) {
        fail(`Change ${change} ja commitada, mas ha alteracoes ou commits posteriores em ${branch}. Revise e integre manualmente na ${mainBranch}.`);
      }
      commitFeito = true;
    }
    console.log(`Retomando change ja arquivada (${rel}).`);
  }
  if (naMain && !git(workDir, ["status", "--porcelain"])) fail(`Ja esta na branch principal (${mainBranch}) sem alteracoes; nada a integrar.`);

  if (!commitFeito) {
    const tel = runGates({ change, workDir, changeDir, arquivada, cfg, hasOpenspec, aceitarDiff: opts.aceitarDiff || null, homologacaoHumana: opts.homologacaoHumana || null });
    console.log(`Gates OK (Diff_Hash ${tel.diffHash}).`);
  }

  // Trabalho feito direto na main do checkout principal: leva para feat/<change> e segue o fluxo normal.
  if (naMain) {
    branch = criarBranchDaChange(workDir, change);
    console.log(`Trabalho estava na ${mainBranch}; movido para a branch ${branch}.`);
  }

  const summary = opts.message || proposalTitle(changeDir) || change;
  if (!arquivada) {
    if (hasOpenspec) {
      if (!runShell(`openspec archive ${change} --yes`, workDir)) fail("openspec archive falhou.");
    } else {
      console.warn("AVISO: CLI openspec nao encontrado; archive pulado.");
    }
  }

  const retomar = `Corrija a causa e rode 'ai-kit close ${change}' de novo`
    + `${opts.type ? ` --type ${opts.type}` : ""} na branch ${branch}.`;
  const commitHash = passo("commit", retomar, () => {
    if (!commitFeito) {
      git(workDir, ["add", "-A"]);
      git(workDir, ["reset", "-q", "--", ".tmp", ".worktrees"]);
      if (!gitOk(workDir, ["diff", "--cached", "--quiet"]).ok) {
        git(workDir, ["commit", "-m", `${type || "feat"}: [${change}] ${summary}`]);
      }
    }
    return git(workDir, ["rev-parse", "--short", "HEAD"]);
  });

  passo("merge", `Commit da change: ${commitHash}. ${retomar}`, () => {
    if (pendencias(mainRoot)) fail(`Checkout principal (${mainRoot}) sujo; limpe ou commite.`);
    if (branch !== mainBranch) git(mainRoot, ["checkout", mainBranch]);
  });
  if (branch !== mainBranch) {
    const m = gitOk(mainRoot, ["merge", "--no-ff", branch, "-m", `merge: [${change}] integra branch na ${mainBranch}`]);
    if (!m.ok) {
      const conflicts = gitOk(mainRoot, ["diff", "--name-only", "--diff-filter=U"]).out;
      gitOk(mainRoot, ["merge", "--abort"]);
      fail(`Merge com conflito, abortado.${conflicts ? `\nArquivos: ${conflicts}` : ""}\n${m.err || m.out}\n`
        + `Parou no passo "merge" (commit da change: ${commitHash}). Em ${mainRoot}, na ${mainBranch}, rode 'git merge --no-ff ${branch}', resolva os conflitos e commite.`);
    }
  }
  const mergeHash = git(mainRoot, ["rev-parse", "--short", "HEAD"]);

  let push = "pulado (remote origin nao configurado)";
  if (gitOk(mainRoot, ["remote", "get-url", "origin"]).ok) {
    const hasUp = gitOk(mainRoot, ["rev-parse", "--abbrev-ref", "@{u}"]).ok;
    const p = gitOk(mainRoot, hasUp ? ["push"] : ["push", "-u", "origin", mainBranch]);
    push = p.ok ? "ok" : `FALHOU (${p.err.split(/\r?\n/).pop()})`;
  }

  let worktree = "n/a";
  if (inWorktree) {
    process.chdir(mainRoot); // o cwd dentro do worktree trava a remocao no Windows
    const w = gitOk(mainRoot, ["worktree", "remove", workDir]);
    if (w.ok) worktree = "removido";
    else {
      worktree = "mantido";
      console.warn(`AVISO: nao foi possivel remover o worktree (${w.err}). Feche o VS Code e rode \`git worktree remove ${workDir}\`.`);
    }
  }
  let branchDel = "n/a";
  if (branch !== mainBranch) {
    const b = gitOk(mainRoot, ["branch", "-d", branch]);
    branchDel = b.ok ? "apagada" : `mantida (${b.err})`;
  }

  console.log(`\nChange ${change} concluida.`);
  console.log(`Commit: ${commitHash} | Merge/HEAD ${mainBranch}: ${mergeHash}`);
  console.log(`Push: ${push} | Worktree: ${worktree} | Branch: ${branchDel}`);
  return { commitHash, mergeHash, push, worktree, branchDel };
}

function runCloseCli(args, deps) {
  const opts = { target: ".", type: null, message: null, aceitarDiff: null, homologacaoHumana: null };
  let change = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--target" && args[i + 1]) opts.target = args[++i];
    else if (a === "--type" && args[i + 1]) opts.type = args[++i];
    else if (a === "--message" && args[i + 1]) opts.message = args[++i];
    else if (a === "--aceitar-diff" && args[i + 1]) opts.aceitarDiff = args[++i];
    else if (a === "--homologacao-humana" && args[i + 1]) opts.homologacaoHumana = args[++i];
    else if (!a.startsWith("-") && !change) change = a;
  }
  try {
    runClose(change, opts, deps);
  } catch (e) {
    if (e instanceof CloseError) {
      console.error(`ai-kit close: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
}

function runStartCli(args) {
  const opts = { target: "." };
  let change = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--target" && args[i + 1]) opts.target = args[++i];
    else if (!args[i].startsWith("-") && !change) change = args[i];
  }
  try {
    runStart(change, opts);
  } catch (e) {
    if (e instanceof CloseError) {
      console.error(`ai-kit start: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
}

module.exports = { runClose, runCloseCli, runStart, runStartCli, CloseError };
