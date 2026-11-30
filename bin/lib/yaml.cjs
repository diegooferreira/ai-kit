"use strict";

// Subconjunto de YAML suficiente para .ai/project.yaml: mapas aninhados por indentação,
// listas em bloco (`- x`, `- chave: valor`) e inline (`[a, "b"]`, `{k: v}`), strings com aspas e comentários.
// Não suporta âncoras, tags, multi-documento nem blocos `|` / `>`.

function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && inDouble) i++;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

// Divide `a, "b, c", d` respeitando aspas e colchetes/chaves aninhados.
function splitTopLevel(text, sep) {
  const parts = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let cur = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\" && inDouble) { cur += ch + (text[++i] || ""); continue; }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "[" || ch === "{") depth++;
      else if (ch === "]" || ch === "}") depth--;
      else if (ch === sep && depth === 0) { parts.push(cur); cur = ""; continue; }
    }
    cur += ch;
  }
  if (cur.trim() || parts.length) parts.push(cur);
  return parts;
}

// Índice do `:` que separa chave e valor (fora de aspas e seguido de espaço/fim), ou -1.
function findKeyColon(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\" && inDouble) i++;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === ":" && !inSingle && !inDouble && (i === text.length - 1 || /\s/.test(text[i + 1]))) return i;
  }
  return -1;
}

function parseScalar(raw) {
  const v = String(raw).trim();
  if (v === "") return null;
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    try { return JSON.parse(v); } catch (_) { return v.slice(1, -1); }
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
  if (v.startsWith("[") && v.endsWith("]")) {
    return splitTopLevel(v.slice(1, -1), ",").map((s) => s.trim()).filter((s) => s !== "").map(parseScalar);
  }
  if (v.startsWith("{") && v.endsWith("}")) {
    const obj = {};
    for (const part of splitTopLevel(v.slice(1, -1), ",")) {
      const idx = findKeyColon(part);
      if (idx < 0) continue;
      obj[unquoteKey(part.slice(0, idx))] = parseScalar(part.slice(idx + 1));
    }
    return obj;
  }
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === "true";
  if (/^(null|~)$/i.test(v)) return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

function unquoteKey(raw) {
  const k = String(raw).trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) return k.slice(1, -1);
  return k;
}

function tokenize(text) {
  const lines = [];
  const src = String(text).replace(/^﻿/, "").split(/\r?\n/);
  for (let n = 0; n < src.length; n++) {
    const cleaned = stripComment(src[n]).replace(/\s+$/, "");
    if (!cleaned.trim()) continue;
    if (/\t/.test(cleaned.match(/^\s*/)[0])) throw new Error(`linha ${n + 1}: tabulação na indentação (use espaços).`);
    lines.push({ indent: cleaned.match(/^ */)[0].length, text: cleaned.trim(), n: n + 1 });
  }
  return lines;
}

function parse(text) {
  const lines = tokenize(text);
  if (lines.length === 0) return {};
  const state = { i: 0 };
  const value = parseBlock(lines, state, lines[0].indent);
  if (state.i < lines.length) throw new Error(`linha ${lines[state.i].n}: indentação inesperada.`);
  return value;
}

function parseBlock(lines, state, indent) {
  return lines[state.i].text.startsWith("- ") || lines[state.i].text === "-"
    ? parseList(lines, state, indent)
    : parseMap(lines, state, indent);
}

// Valor após `chave:` — inline, ou bloco filho mais indentado (ou lista no mesmo nível da chave).
function parseValue(rest, lines, state, parentIndent) {
  if (rest !== "") return parseScalar(rest);
  const next = lines[state.i];
  if (!next) return null;
  if (next.indent > parentIndent) return parseBlock(lines, state, next.indent);
  if (next.indent === parentIndent && (next.text.startsWith("- ") || next.text === "-")) return parseList(lines, state, parentIndent);
  return null;
}

function parseMap(lines, state, indent) {
  const obj = {};
  while (state.i < lines.length) {
    const line = lines[state.i];
    if (line.indent < indent) break;
    if (line.indent > indent) throw new Error(`linha ${line.n}: indentação inesperada.`);
    if (line.text.startsWith("- ")) break;
    const idx = findKeyColon(line.text);
    if (idx < 0) throw new Error(`linha ${line.n}: esperado "chave: valor".`);
    const key = unquoteKey(line.text.slice(0, idx));
    state.i++;
    obj[key] = parseValue(line.text.slice(idx + 1).trim(), lines, state, indent);
  }
  return obj;
}

function parseList(lines, state, indent) {
  const arr = [];
  while (state.i < lines.length) {
    const line = lines[state.i];
    if (line.indent !== indent || !(line.text.startsWith("- ") || line.text === "-")) break;
    const rest = line.text.slice(1).trim();
    if (rest === "") {
      state.i++;
      const next = lines[state.i];
      arr.push(next && next.indent > indent ? parseBlock(lines, state, next.indent) : null);
      continue;
    }
    const idx = findKeyColon(rest);
    const isInline = rest.startsWith("[") || rest.startsWith("{") || rest.startsWith('"') || rest.startsWith("'");
    if (idx >= 0 && !isInline) {
      // `- chave: valor` abre um mapa cujas demais chaves ficam alinhadas com a primeira.
      const childIndent = indent + (line.text.length - line.text.slice(1).trimStart().length);
      lines[state.i] = { indent: childIndent, text: rest, n: line.n };
      arr.push(parseMap(lines, state, childIndent));
    } else {
      state.i++;
      arr.push(parseScalar(rest));
    }
  }
  return arr;
}

module.exports = { parse, parseScalar };
