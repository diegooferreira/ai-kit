---
name: openspec-update-change
description: Atualiza pontualmente proposal, design, specs ou tasks de uma change ativa após feedback da revisão ou descoberta técnica.
managed-by: ai-kit
tier_ideal: T2_CONSTRUTOR
esforco_ideal: medium
fallback_cota: T3_OPERADOR
---

# Skill: openspec-update-change

## Execução
1. Leia `.ai/project.yaml`, `openspec/changes/<change>/handoff.md` e (se existir) `revisao-proposta.md`.
2. **Escopo = só o que o usuário escolheu** (na conversa ou no bloco "Ajustes escolhidos pelo usuário" do prompt do worker): itens do relatório (bloqueantes, importantes, sugestões) e/ou instruções livres. Nunca aplique item não pedido. Sem escolha explícita: pergunte; em execução headless, grave `status: BLOQUEADA`, `gate: human` e pare.
3. Carregue apenas os artefatos da change afetados pelos ajustes escolhidos.
4. Aplique a atualização mantendo consistência cruzada entre `proposal.md` (incluindo frontmatter `risk`/`sensitive_paths`), `design.md`, `specs/` e `tasks.md` (**nunca apague tarefas `[x]` já concluídas**).
5. Rode `openspec validate <change> --strict` para confirmar integridade estrutural.
6. **Checkpoint:** atualize `handoff.md` conforme `templates/handoff.md`: resumo dos ajustes aplicados em Histórico, `stage: 02-propor`, `next: { stage: 03-revisar, ia: agy, skill: revisar-proposta }`, `gate: none`, `status: PRONTO`.
7. **Nova revisão em subagente limpo:** siga os passos 2 a 4 do Encerramento de `.agent/skills/openspec-propose/SKILL.md` (mesmo contrato do subagente, relatório devolvido ao usuário, nenhuma correção nesta sessão).
