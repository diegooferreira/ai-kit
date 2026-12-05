#!/usr/bin/env node
// managed-by: ai-kit
// Hook PreToolUse (Bash): compacta saída de build/test/lint preservando exit code.
// Auto-aprova SOMENTE comandos que casam com Bash(...) de permissions.allow do projeto; senão não reescreve.
"use strict";

const fs = require("fs");
const path = require("path");

const PNPM_OPCOES = "(?:(?:-C|--dir|--filter|-F)\\s+\\S+\\s+|(?:-r|--recursive)\\s+)*";

const FILTROS = [
  {
    nome: "dotnet test / vstest",
    comando: /^(dotnet\s+test|vstest\.console(\.exe)?)\b/i,
    padrao: "error|warn|fail|exception|passed!|failed!|total tests|^Test Run|passed:|skipped:|aprovad|com falha|Line coverage|Branch coverage|Coverage|threshold|\\[FAIL\\]|Assert|Shouldly"
  },
  {
    nome: "dotnet build / msbuild",
    comando: /^(dotnet\s+build|msbuild(\.exe)?)\b/i,
    padrao: "error|warning\\(s\\)|Build succeeded|Build FAILED|Error\\(s\\)"
  },
  {
    nome: "npm/yarn/pnpm test, vitest, jest ou playwright",
    comando: new RegExp(
      `^(npm|yarn)\\s+(run\\s+)?test\\b|^pnpm\\s+${PNPM_OPCOES}(run\\s+)?test\\b|^(npx\\s+|pnpm\\s+${PNPM_OPCOES}(exec\\s+)?)?(vitest|jest|playwright)\\b`,
      "i"
    ),
    padrao: "fail|error|✓|✗|passed|failed|skipped|Tests |Test Files |Coverage|threshold|Assert|Expected|Received"
  },
  {
    nome: "npm/yarn/pnpm build, lint ou tsc",
    comando: new RegExp(
      `^(npm|yarn)\\s+(run\\s+)?(build|lint|typecheck)\\b|^pnpm\\s+${PNPM_OPCOES}(run\\s+)?(build|lint|typecheck)\\b|^(npx\\s+|pnpm\\s+${PNPM_OPCOES}(exec\\s+)?)?(tsc|eslint)\\b`,
      "i"
    ),
    padrao: "error|warning|fail|✖|problems"
  }
];

const IGNORAR_SE_CONTEM = ["--watch", "-w ", "tail -f", "| cat", "> ", ">>", "$(", "`"];
const MAX_LINHAS = 80;

const RUIDO_FINAL = [
  /\s+2>&1\s*$/,
  /\s*\|\s*tail(\s+-n)?\s+-?\d+\s*$/i,
  /\s*\|\s*head(\s+-n)?\s+-?\d+\s*$/i
];

main();

function main() {
  try {
    const raw = fs.readFileSync(0, "utf8");
    if (!raw.trim()) return noop();
    const payload = JSON.parse(raw);
    const original = payload?.tool_input?.command;
    if (payload.tool_name !== "Bash" || typeof original !== "string") return noop();

    const comando = normalizarComando(original);
    const filtro = encontrarFiltroSeguro(comando);
    if (!filtro) return noop();

    // O resumo de cobertura já é compacto; filtrar apagaria percentuais e arquivos abaixo do piso.
    if (ehComandoDeCobertura(comando)) return noop();

    // Só reescreve se o comando já seria permitido; caso contrário deixa o fluxo nativo de permissões.
    if (temMetacaractere(comando)) return noop();
    const restritivas = [...carregarRegras("deny"), ...carregarRegras("ask")];
    // Regra que o hook não sabe avaliar (`Bash` solto, sintaxe `:*`): não decide, deixa o fluxo nativo
    if (restritivas.some((r) => r === "Bash" || /^Bash\(.*:\*\)$/.test(r))) return noop();
    if (casaPermissao(comando, restritivas)) return noop();
    if (!casaPermissao(comando, carregarRegras("allow"))) return noop();

    responderComando(construirComandoFiltrado(comando, filtro.padrao));
  } catch (_) {
    noop();
  }
}

// Remove `2>&1`, `| tail [-n] N` e `| head [-n] N` do final, em qualquer ordem.
function normalizarComando(comando) {
  let atual = comando.trim();
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (const re of RUIDO_FINAL) {
      const proximo = atual.replace(re, "");
      if (proximo !== atual) {
        atual = proximo.trim();
        mudou = true;
      }
    }
  }
  return atual;
}

// Valores de commands.coverage em .ai/project.yaml (o hook é copiado sozinho: leitura mínima, sem parser).
function comandosDeCobertura() {
  try {
    const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const linhas = fs.readFileSync(path.join(dir, ".ai", "project.yaml"), "utf8").split(/\r?\n/);
    const valores = [];
    let emCommands = false;
    let recuo = -1;
    for (const linha of linhas) {
      if (!linha.trim() || linha.trim().startsWith("#")) continue;
      const atual = linha.length - linha.trimStart().length;
      if (atual === 0) { emCommands = /^commands:/.test(linha); recuo = -1; continue; }
      if (!emCommands) continue;
      const chave = linha.trim().match(/^coverage:\s*(.*)$/);
      if (chave) {
        recuo = atual;
        for (const m of chave[1].matchAll(/:\s*["']([^"']+)["']/g)) valores.push(m[1]);
        continue;
      }
      if (recuo < 0 || atual <= recuo) { recuo = -1; continue; }
      const m = linha.trim().match(/^[^:]+:\s*(?:"([^"]*)"|'([^']*)'|([^#]+))/);
      if (m) valores.push((m[1] || m[2] || m[3] || "").trim());
    }
    return valores.filter(Boolean);
  } catch (_) {
    return [];
  }
}

function ehComandoDeCobertura(comando) {
  const alvo = comando.replace(/^cd\s+\S+\s*&&\s*/, "");
  return comandosDeCobertura().some((c) => alvo === c || alvo.startsWith(`${c} `));
}

// Junta as regras de todos os escopos (projeto, local do projeto e usuário).
function carregarRegras(tipo) {
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const home = process.env.USERPROFILE || process.env.HOME || "";
  const arquivos = [
    path.join(dir, ".claude", "settings.json"),
    path.join(dir, ".claude", "settings.local.json"),
    home && path.join(home, ".claude", "settings.json")
  ].filter(Boolean);
  const regras = [];
  for (const arquivo of arquivos) {
    try {
      const lista = JSON.parse(fs.readFileSync(arquivo, "utf8"))?.permissions?.[tipo];
      if (Array.isArray(lista)) regras.push(...lista);
    } catch (_) {}
  }
  return regras;
}

// Para auto-allow, só `cd <dir> && <cmd>` simples: nada de &, <, >, $, aspas, chaves, barra invertida.
function temMetacaractere(comando) {
  return /[&<>$`{}"'\\\r]/.test(comando.replace(/&&/g, " "));
}

// Casa o comando com entradas `Bash(padrão)`; o único curinga é `*`.
function casaPermissao(comando, allow) {
  return allow.some((regra) => {
    const m = /^Bash\((.*)\)$/.exec(regra);
    if (!m) return false;
    const paraRegex = (p) => new RegExp("^" + p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
    // ` *` final também aceita o comando sem argumentos (ex.: `dotnet test`)
    return paraRegex(m[1]).test(comando) || (m[1].endsWith(" *") && paraRegex(m[1].slice(0, -2)).test(comando));
  });
}

function encontrarFiltroSeguro(comando) {
  if (IGNORAR_SE_CONTEM.some((trecho) => comando.includes(trecho))) return null;
  // Bloqueia pipes, ponto-e-vírgula, OR ou subshell; permite no máximo `cd <dir> && <cmd>`
  if (/[;|()\n]|\|\|/.test(comando)) return null;

  const partes = comando.split("&&").map((p) => p.trim()).filter(Boolean);
  if (partes.length === 0 || partes.length > 2) return null;
  if (partes.length === 2 && !/^cd\s+\S+$/i.test(partes[0])) return null;

  const alvo = partes[partes.length - 1].replace(/^(\w+=\S*\s+)+/, "");
  return FILTROS.find((item) => item.comando.test(alvo)) || null;
}

function construirComandoFiltrado(comandoOriginal, padraoGrep) {
  // Caminho resolvido aqui: CLAUDE_PROJECT_DIR existe no processo do hook, mas pode estar vazia
  // no shell que executa o comando (o log iria para /.tmp/logs).
  const dirProjeto = (process.env.CLAUDE_PROJECT_DIR || process.cwd()).replace(/\\/g, "/").replace(/'/g, "'\\''");
  const dirLogs = `'${dirProjeto}/.tmp/logs'`;
  const arquivoLog = `${dirLogs}/"saida-$$.log"`;
  const comandoEscapado = comandoOriginal.replace(/'/g, "'\\''");
  const padraoEscapado = padraoGrep.replace(/'/g, "'\\''");
  return [
    `mkdir -p ${dirLogs}`,
    `log=${arquivoLog}`,
    `bash -c '${comandoEscapado}' > "$log" 2>&1`,
    "codigo_saida=$?",
    `filtrado=$(grep -E -i '${padraoEscapado}' "$log" | awk '!visto[$0]++' | tail -${MAX_LINHAS})`,
    `if [ -n "$filtrado" ]; then printf '%s\\n' "$filtrado"; elif [ $codigo_saida -ne 0 ]; then tail -30 "$log"; fi`,
    `echo "(exit $codigo_saida; log completo: grep -n -A 20 <padrão> $log)"`,
    "exit $codigo_saida"
  ].join("; ");
}

function responderComando(comandoFiltrado) {
  // Chega aqui só se o comando original casou com permissions.allow do projeto
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      permissionDecisionReason: "[ai-kit] comando coberto por permissions.allow; saída filtrada",
      updatedInput: { command: comandoFiltrado }
    }
  }));
}

function noop() {
  process.stdout.write("{}");
}
