---
# managed-by: ai-kit
change: <nome-kebab sem data>
stage: 01-explorar|02-propor|03-revisar|04-aplicar|05-homologar|06-concluir
status: EM_ANDAMENTO|PRONTO|AGUARDANDO_HUMANO|HOMOLOGADO|BLOQUEADA
gate: none|human            # human = fluxo para e aguarda o usuário; none = pode seguir para `next`
next: { stage: <stage>, ia: claude|agy|humano, skill: <nome> }
risk: low|medium|high
approved: no|telegram|pc    # opcional, só do worker (se ativo); nunca pela IA; o fluxo local não depende dele
diff_hash: <12 hex>|-
attempts: { apply_fix: 0 }   # opcional, só do worker (se ativo)
---
## Entrada para a próxima etapa (≤ 10 linhas)
## Carregar somente (lista de caminhos)
## Histórico (append-only, 1 linha por etapa)
