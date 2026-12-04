// managed-by: ai-kit
// Hook PreToolUse (Write|Edit|MultiEdit|Bash): protege .env, arquivos managed-by: ai-kit, artefatos OpenSpec e frontmatter paths: em dominio/.
// "deny" so para segredo (.env) e formato invalido (paths: em dominio/). Regra de papel ou arquivo gerenciado
// vira "ask": o usuario ve o motivo, aprova ou nega, e a aprovacao vale (pedido explicito prevalece sobre o kit).
"use strict";

const fs = require("fs");
const path = require("path");

function readStdin() {
  try { return fs.readFileSync(0, "utf8"); } catch (_) { return ""; }
}

function decide(decision, reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision,
      permissionDecisionReason: reason
    }
  }));
  process.exit(0);
}

const deny = (reason) => decide("deny", reason);
const ask = (reason) => decide("ask", `${reason} Aprove so se voce pediu esta alteracao.`);

function isCentralAiKitRepo() {
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  return fs.existsSync(path.join(projectDir, "bin", "ai-kit.cjs"))
    && fs.existsSync(path.join(projectDir, "core", ".claude", "settings.json"));
}

function extractTargets(payload) {
  const input = payload?.tool_input || {};
  if (payload.tool_name === "MultiEdit" && Array.isArray(input.edits)) {
    return input.edits.map((e) => ({
      filePath: String(e.file_path || input.file_path || ""),
      mode: "edit",
      oldStr: String(e.old_string || ""),
      newStr: String(e.new_string || "")
    }));
  }
  const filePath = String(input.file_path || input.path || "");
  if (!filePath) return [];
  if (payload.tool_name === "Write") {
    return [{ filePath, mode: "write", content: String(input.content || "") }];
  }
  return [{
    filePath,
    mode: "edit",
    oldStr: String(input.old_string || ""),
    newStr: String(input.new_string || "")
  }];
}

const ENV_TEMPLATE = /\.(example|sample|template)$/i;
const ENV_FILE = /^\.env(\..+)?$/i;
// Qualquer menção a .env* (inclui globs) fora de templates, em qualquer posição do comando
const MENCAO_ENV = /(?:^|[\s"'=\/\\(`])(\.env(?:\.[\w.-]+|[*?])?)(?![\w])/gi;
const ESCRITORES_ARGS = /^(tee|set-content|out-file|add-content)$/i;
const PROTEGIDOS_OPENSPEC = [
  /(^|\/)openspec\/specs(\/|$)/,
  /(^|\/)openspec\/changes\/[^/]+\/proposal\.md$/,
  /(^|\/)openspec\/changes\/[^/]+\/design\.md$/,
  /(^|\/)openspec\/changes\/[^/]+\/specs(\/|$)/
];

function tokenizar(segmento) {
  return (segmento.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((t) => t.replace(/^["']|["']$/g, ""));
}

function ehEnvSecreto(token) {
  const base = path.basename(token.replace(/\\/g, "/"));
  return ENV_FILE.test(base) && !ENV_TEMPLATE.test(base);
}

function ehProtegidoOpenspec(token) {
  const n = token.replace(/\\/g, "/");
  return PROTEGIDOS_OPENSPEC.some((re) => re.test(n));
}

function verificarBash(comando) {
  for (const m of comando.matchAll(MENCAO_ENV)) {
    if (!ENV_TEMPLATE.test(m[1])) deny(`[ai-kit] Comando bloqueado: referencia "${m[1]}". Segredos ficam fora da IA; use .env.example.`);
  }

  const segmentos = comando.split(/\|\||&&|;|\||\n/);
  for (const seg of segmentos) {
    const tokens = tokenizar(seg.trim());
    if (tokens.length === 0) continue;
    const idx = tokens.findIndex((t) => !/^\w+=/.test(t));
    if (idx < 0) continue;
    const cmd = tokens[idx].replace(/^.*[\\/]/, "");
    const args = tokens.slice(idx + 1);

    // Redirecionamentos (>, >>, 2>) para arquivos protegidos
    for (const m of seg.matchAll(/(?:^|[\s\d])>>?\s*("[^"]+"|'[^']+'|[^\s;|&<>]+)/g)) {
      const alvo = m[1].replace(/^["']|["']$/g, "");
      if (alvo.startsWith("&")) continue;
      if (ehProtegidoOpenspec(alvo)) ask(`[ai-kit] Escrita via redirecionamento em "${alvo}" (artefato OpenSpec protegido; o caminho normal e openspec-update-change).`);
    }

    let candidatos = [];
    if (/^sed$/i.test(cmd) && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place"))) candidatos = args;
    else if (ESCRITORES_ARGS.test(cmd)) candidatos = args;
    else if (/^(cp|mv|copy|move|copy-item|move-item)$/i.test(cmd)) {
      const posicionais = args.filter((a) => !a.startsWith("-"));
      candidatos = posicionais.slice(-1);
    }
    const alvo = candidatos.find((a) => ehProtegidoOpenspec(a));
    if (alvo) ask(`[ai-kit] Escrita em "${alvo}" (artefato OpenSpec protegido; o caminho normal e openspec-update-change).`);
  }
}

function main() {
  const raw = readStdin();
  if (!raw.trim()) process.exit(0);

  let payload;
  try { payload = JSON.parse(raw); } catch (_) { process.exit(0); }

  if (payload.tool_name === "Bash") {
    const comando = payload?.tool_input?.command;
    if (typeof comando === "string") verificarBash(comando);
    process.exit(0);
  }

  const insideCentralKit = isCentralAiKitRepo();
  const targets = extractTargets(payload);

  for (const t of targets) {
    if (!t.filePath) continue;
    const normalized = t.filePath.replace(/\\/g, "/");
    const baseName = path.basename(normalized);

    // 1. Bloquear escrita acidental em arquivos .env com segredos
    if (/^\.env(\..+)?$/i.test(baseName) && !/\.example$|\.sample$|\.template$/i.test(baseName)) {
      deny(`[ai-kit] Escrita bloqueada em "${baseName}". Use .env.example para templates e mantenha segredos fora da IA.`);
    }

    // 2. Proteger arquivos managed-by: ai-kit contra edição manual dentro de projetos destino.
    // openspec/changes/ fica de fora: são artefatos de trabalho que herdam a marca do template.
    const artefatoDeChange = /(^|\/)openspec\/changes\//.test(path.posix.normalize(normalized));
    if (!insideCentralKit && !artefatoDeChange && fs.existsSync(t.filePath)) {
      try {
        const current = fs.readFileSync(t.filePath, "utf8");
        const cabecalho = current.slice(0, 400);
        if (cabecalho.includes("managed-by: ai-kit") || cabecalho.includes('"_managedBy": "ai-kit"')) {
          ask(`[ai-kit] "${normalized}" e gerenciado pelo Core (managed-by: ai-kit): o proximo "ai-kit sync" sobrescreve esta edicao; a correcao definitiva e no repositorio central.`);
        }
      } catch (_) {}
    }

    // 3. Garantir frontmatter paths: em .claude/rules/dominio/ tanto em Write quanto em Edit/MultiEdit
    if (normalized.includes(".claude/rules/dominio/") && normalized.endsWith(".md")) {
      let resultingContent = "";
      if (t.mode === "write") {
        resultingContent = t.content;
      } else if (fs.existsSync(t.filePath)) {
        try {
          const current = fs.readFileSync(t.filePath, "utf8");
          resultingContent = t.oldStr ? current.replace(t.oldStr, t.newStr) : current;
        } catch (_) {}
      }
      if (resultingContent && !/^---\r?\n[\s\S]*?^paths:/m.test(resultingContent)) {
        deny(`[ai-kit] Toda regra em .claude/rules/dominio/ DEVE manter frontmatter YAML com "paths:" obrigatorio.`);
      }
    }
  }
}

main();
