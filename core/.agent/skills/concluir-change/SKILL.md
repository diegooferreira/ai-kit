---
name: concluir-change
description: Sincroniza os docs mapeados em project.yaml a partir de entrega.md, handoff.md e git diff --stat e fecha a change com `ai-kit close` (gates, archive, commit, merge, push e limpeza determinísticos). Gera o prompt da próxima fatia.
managed-by: ai-kit
tier_ideal: T3_OPERADOR
esforco_ideal: low
fallback_cota: T3_OPERADOR
---

# Skill: concluir-change

Ordem fixa: **sincronizar docs → `ai-kit close <change>` → próxima fatia**. Gates, archive, commit, merge, push e remoção do worktree são do CLI (determinístico); esta skill não os repete.

> **Regra Anti-Vibe-Coding:** o fechamento promove a change para a `main`. Só rode `ai-kit close` após a homologação humana (botão "Itens humanos validados" ou confirmação explícita no PC).

## 1. Sincronizar Documentação (orientado por `.ai/project.yaml`)
Economize contexto: use `entrega.md`, `handoff.md` e `git diff --stat`. Atualize apenas o que mudou:
- `paths.application_map`: novos módulos, rotas, tabelas, eventos ou comandos da seção `Mapa` de `entrega.md`.
- `paths.technical_memory`: `Armadilhas e aprendizados técnicos` de `entrega.md` com `(Ref: <change>)`, se diferente de `nenhum`.
- `paths.open_questions`: remover dúvidas resolvidas e registrar novas.
- `paths.decisions`: atualizar status de decisões efetivadas pela change.
- `paths.plan`: marcar a fatia como `Concluída` com a data atual, 1 linha no histórico e apontar a próxima fatia.
- `README.md` / `AGENTS.md` / `CLAUDE.md`: somente se a change alterou comando essencial, estrutura ou pré-requisito.
- `extra_docs_sync` (se listado): aplicar só quando a condição `when` se cumprir.
- Nunca edite `openspec/specs/` manualmente (`openspec archive` aplica as delta specs).

## 2. Fechar
1. Não altere código nem o `stage` do `handoff.md` antes do CLI: o `Diff_Hash` precisa continuar igual ao de `entrega.md` e o handoff precisa seguir `status: HOMOLOGADO`.
2. Rode `ai-kit close <change> [--type <feat|fix|refactor|docs|test|chore>] [--message "<resumo>"]` no worktree (ou `--target <dir>`). Sem `--type`/`--message`, usa `feat` e o título do `proposal.md`.
3. O CLI para no primeiro gate que falhar (entrega, `Diff_Hash`, `tasks.md`, handoff `HOMOLOGADO`, `openspec validate --strict`, `commands.sanity_build`) com exit ≠ 0. Reporte a mensagem e devolva ao `/aplicar-change` ou `homologar-change`; não contorne o gate e **não** grave `06-concluir`.
   Só com exit 0, e se o `handoff.md` ainda existir (sem CLI openspec não há archive), grave `stage: 06-concluir` com 1 linha no Histórico.
4. Se o CLI avisar que não removeu o worktree (lock), repasse o aviso ao usuário: "feche o VS Code e rode `git worktree remove <path>`".
5. Merge com conflito ou checkout principal sujo: o CLI aborta; informe ao usuário e pare.

## 3. Resumo e Próxima Fatia
1. Leia a próxima fatia pendente em `paths.queue_dir` (se existir) ou em `paths.plan` (`grep -n` + leitura pontual).
2. Apresente: change concluída, hashes de commit/merge, status de push/worktree, docs sincronizados.
3. **Prompt da próxima fatia em ≤ 5 linhas**, indicando se começa por `openspec-explore` ou `openspec-propose` (ou `/iniciar <slug>` no Telegram).
