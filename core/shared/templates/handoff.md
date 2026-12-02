---
# managed-by: ai-kit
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
