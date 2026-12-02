# Contratos ai-kit v2.3 (não alterar)

Todo pacote (P1..P8) obedece a este arquivo. Se algo aqui conflitar com o código atual, o contrato vence.

## 1. handoff.md
Template em `core/shared/templates/handoff.md` (o sync copia para `.claude/templates/` e `.agent/templates/`).

```markdown
---
change: <nome-kebab sem data>
stage: 01-explorar|02-propor|03-revisar|04-aplicar|05-homologar|06-concluir
status: EM_ANDAMENTO|PRONTO|AGUARDANDO_HUMANO|HOMOLOGADO|BLOQUEADA
gate: none|human            # human = worker para e notifica; none = worker executa `next`
next: { stage: <stage>, ia: claude|agy|humano, skill: <nome> }
risk: low|medium|high
approved: no|telegram|pc    # gravado só pelo worker/CLI, nunca pela IA
diff_hash: <12 hex>|-
attempts: { apply_fix: 0 }   # gravado só pelo worker
---
## Entrada para a próxima etapa (≤ 10 linhas)
## Carregar somente (lista de caminhos)
## Histórico (append-only, 1 linha por etapa)
```

Regra: cada etapa termina gravando o frontmatter. O worker lê **só o frontmatter** para decidir o próximo passo (mesma IA ou outra).

## 2. `.ai/project.yaml` (chaves novas; parser sem dependências)

```yaml
automation:
  explore: ask            # ask | auto (auto = segue para propose se não houver dúvida bloqueante)
  max_auto_fix: 1         # rodadas automáticas de correção na homologação (proposta nunca é automática)
  close: telegram         # pc | telegram (telegram = botão "Itens humanos validados" dispara o fechamento; risk high sempre pc)
  resume_on_quota: true
commands:
  build: "..."
  test: "..."
  lint: "..."
  sanity_build: "..."
  suites:
    api: "..."
    web: "..."
reviewers:
  - skill: revisar-ui
    paths: ["web/**"]
guardrails:
  ternary: block          # block | warn | off
permissions:
  extra_allow: ["Bash(docker compose up *)"]
roots:                    # preenche {{roots.x}} nos globs das stacks
  api: src/Api
  web: web
```

## 3. Paradas humanas (únicas)
1. Dúvida bloqueante na exploração (ou sempre, se `automation.explore: ask`).
2. Aprovação da proposta (Telegram; `risk: high` só no PC via `ai-kit worker approve`).
3. Homologação humana: botão "✅ Itens humanos validados" no Telegram, que dispara o fechamento (`concluir-change` → `ai-kit close`), exceto `risk: high` (PC).
Todo o resto é automático, com circuit breaker `max_auto_fix`. Falha além do limite → `status: BLOQUEADA`, `gate: human`.

## 4. Regras de execução dos pacotes
- Node ≥ 18, CommonJS `.cjs`, zero dependências.
- Leia só os arquivos listados no pacote (use grep para localizar trechos). Não releia o que já editou.
- Não altere arquivos de outros pacotes.
- Ao final: `git add` **apenas** dos arquivos que você criou/alterou (nunca `*.zip` nem `.worker-data/`) e `git commit -m "refactor(v2.3): <pacote> <resumo>"`.
- Retorno final ≤ 10 linhas: arquivos alterados, verificações rodadas + resultado, pendências para outros pacotes.
