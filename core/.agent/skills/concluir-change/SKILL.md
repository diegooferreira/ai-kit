---
name: concluir-change
description: Sincroniza os docs mapeados em project.yaml a partir de entrega.md, handoff.md e git diff --stat e fecha a change com `ai-kit close` (gates, archive, commit, merge, push e limpeza determinísticos). Gera o prompt da próxima fatia.
managed-by: ai-kit
tier_ideal: T3_OPERADOR
esforco_ideal: low
fallback_cota: T3_OPERADOR
---

# Skill: concluir-change

Ordem fixa: **conferir o diff → sincronizar docs → `ai-kit close <change>` → próxima fatia**. Gates, archive, commit, merge, push e remoção do worktree são do CLI (determinístico); esta skill não os repete.

> **Regra Anti-Vibe-Coding:** o fechamento promove a change para a `main`. Só rode `ai-kit close` após a homologação humana: confirmação explícita do usuário na conversa (ou o botão "Itens humanos validados", se o worker opcional estiver ativo). O fluxo nunca depende do worker.

## 0. Conferir o que vai entrar
Rode `git status --short`. O CLI commita tudo o que estiver no checkout (exceto `.tmp/` e `.worktrees/`). Se aparecer arquivo que não combina com a change (`entrega.md`, `tasks.md`, `git diff --stat`), liste esses arquivos e pergunte uma vez antes de seguir. Não precisa criar branch: se o trabalho estiver na principal, o CLI o move para `feat/<change>` sozinho.

## 1. Sincronizar Documentação (orientado por `.ai/project.yaml`)
Economize contexto: use `entrega.md`, `handoff.md` e `git diff --stat`. Atualize apenas o que mudou, **somente em arquivos `.md`** (Markdown fica fora do `Diff_Hash`; qualquer outro arquivo editado aqui quebra o gate 2):
- `paths.application_map`: novos módulos, rotas, tabelas, eventos ou comandos da seção `Mapa` de `entrega.md`.
- `paths.technical_memory`: `Armadilhas e aprendizados técnicos` de `entrega.md` com `(Ref: <change>)`, se diferente de `nenhum`.
- `paths.open_questions`: remover dúvidas resolvidas e registrar novas.
- `paths.decisions`: atualizar status de decisões efetivadas pela change.
- `paths.plan`: marcar a fatia como `Concluída` com a data atual, 1 linha no histórico e apontar a próxima fatia.
- `README.md` / `AGENTS.md` / `CLAUDE.md`: somente se a change alterou comando essencial, estrutura ou pré-requisito.
- `extra_docs_sync` (se listado): aplicar só quando a condição `when` se cumprir.
- Nunca edite `openspec/specs/` manualmente (`openspec archive` aplica as delta specs).

## 2. Fechar
1. Não altere código nem o frontmatter do `handoff.md` antes do CLI: o `Diff_Hash` precisa continuar igual ao de `entrega.md` e o handoff segue `status: HOMOLOGADO` (ou `AGUARDANDO_HUMANO`, se restaram itens humanos).
2. Rode `ai-kit close <change> [--type <feat|fix|refactor|docs|test|chore>] [--message "<resumo>"]` no checkout da change (ou `--target <dir>`). Sem `--type`/`--message`, usa `feat` e o título do `proposal.md`.
   - **Handoff `AGUARDANDO_HUMANO`:** mostre o checklist humano pendente e pergunte ao usuário se validou. Só com o "sim" dele, acrescente `--homologacao-humana "<o que o usuário disse que validou>"`: o CLI grava `HOMOLOGADO` no handoff e a trilha em `entrega.md`. Nunca grave `HOMOLOGADO` à mão.
3. O CLI para no primeiro gate que falhar (entrega, `Diff_Hash`, `tasks.md`, handoff `HOMOLOGADO`, `openspec validate --strict`, `commands.sanity_build`) com exit ≠ 0. Não contorne o gate por conta própria e **não** grave `06-concluir`. Reporte a mensagem e ofereça só caminhos executáveis:
   - **`Diff_Hash` divergente:** (a) devolver ao `/aplicar-change`/`homologar-change` para revalidar; ou (b) aceitar o delta. Se o usuário autorizar (b), rode de novo com `--aceitar-diff "<o que mudou e por quê>"`: o CLI regrava o hash e registra o aceite em `entrega.md` (seção "Aceites humanos"). Não edite `entrega.md` à mão para isso.
   - **Demais gates:** devolva ao `/aplicar-change` ou `homologar-change`, salvo pedido explícito do usuário (ver regra de precedência).
4. Só com exit 0, e se o `handoff.md` ainda existir na pasta arquivada, grave `stage: 06-concluir` com 1 linha no Histórico.
5. Se o CLI avisar que não removeu o worktree (lock), repasse o aviso ao usuário: "feche o VS Code e rode `git worktree remove <path>`".
6. Merge com conflito ou checkout principal sujo: o CLI aborta; informe ao usuário e pare.

## 3. Resumo e Próxima Fatia
1. Leia a próxima fatia pendente em `paths.queue_dir` (se existir) ou em `paths.plan` (`grep -n` + leitura pontual).
2. Apresente: change concluída, hashes de commit/merge, status de push/worktree, docs sincronizados.
3. **Prompt da próxima fatia em ≤ 5 linhas**, indicando se começa por `openspec-explore` ou `openspec-propose` (com o worker opcional ativo, também `/iniciar <slug>` no Telegram).
