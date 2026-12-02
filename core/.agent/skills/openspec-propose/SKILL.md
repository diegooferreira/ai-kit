---
name: openspec-propose
description: Gera os artefatos OpenSpec (proposal.md com frontmatter de risco, design.md com critérios travados, delta specs/ e tasks.md em Blocos Atômicos) e dispara a revisão (`revisar-proposta`) em subagente de contexto limpo.
managed-by: ai-kit
tier_ideal: T1_ARQUITETO
esforco_ideal: high
fallback_cota: T2_CONSTRUTOR
---

# Skill: openspec-propose

## Leitura Mínima Obrigatória
1. `.ai/project.yaml` e `openspec/config.yaml`
2. `openspec/changes/<change>/exploracao.md` (se existir)
3. `paths.decisions` (não reabrir ADRs aceitos) e `paths.technical_memory` (evitar armadilhas conhecidas)
4. Apenas a seção relevante de `paths.business_rules`, `openspec/specs/<dominio>/` e as rules aplicáveis em `.claude/rules/dominio/` e `.claude/rules/stacks/`

## Entregáveis em `openspec/changes/<change>/`
1. **`proposal.md`:** inicia obrigatoriamente com o frontmatter YAML de risco, seguido de contexto, objetivo, DENTRO/FORA do escopo, IDs de regras de negócio (`RN-XXX`) e ADRs relacionadas:
   ```yaml
   ---
   risk: low # low | medium | high (auth/RLS/migration destrutiva/financeiro/fiscal = high)
   needs_explore: false
   sensitive_paths: []
   ---
   ```
2. **`design.md`:** decisões técnicas, camada explícita de cada peça nova, contratos REST/eventos (rotas, verbos, DTOs, códigos HTTP, `ErrorResponse`), dono da validação de entrada, impacto em migrations, segurança/tenant e **critérios de aceite + invariantes de teste travados** (que o executor não pode enfraquecer).
3. **`specs/<dominio>/spec.md`:** delta specs verificáveis no formato `GIVEN / WHEN / THEN` (requisitos e cenários completos).
4. **`tasks.md`:** tarefas divididas em **Blocos Atômicos** (`## 1.`, `## 2.`, ..., 3 a 6 itens por bloco com testes inclusos), encerrando com o bloco fixo:

```markdown
## Verificação
- [ ] V.1 Suíte completa de build, lint e testes verdes
- [ ] V.2 Revisão de código e regras aplicáveis
- [ ] V.3 `openspec validate <change> --strict` sem erros
- [ ] V.4 Coletar `ai-kit telemetry`, gerar `entrega.md` (com `Diff_Hash`) e atualizar `handoff.md`
```

5. Se a change estiver listada em `paths.plan`, atualize o status dela para `Em andamento`.

## Encerramento — revisão em subagente limpo (sempre)
Vale para qualquer canal (CLI, IDE ou worker/Telegram).

1. **Checkpoint:** atualize `openspec/changes/<change>/handoff.md` conforme `templates/handoff.md`: `stage: 02-propor`, `status: PRONTO`, `gate: none`, `risk` da proposta, `next: { stage: 03-revisar, ia: agy, skill: revisar-proposta }`.
2. **Revisão:** lance **1 subagente com contexto limpo** (sem o histórico desta sessão) com o contrato:
   > "Execute a skill `.agent/skills/revisar-proposta/SKILL.md` para a change `<change>`. Você não escreveu esta proposta: avalie só o que está em disco. Não altere `proposal.md`, `design.md`, `specs/` nem `tasks.md`. Grave `revisao-proposta.md` e atualize `handoff.md` conforme a skill. Nunca lance subagentes. Retorne o relatório completo."
3. **Não revise nem corrija nada nesta sessão.** Apresente ao usuário o relatório devolvido (Bloqueante / Importante / Sugestão) e encerre: aplicar ajustes (`openspec-update-change` com os itens escolhidos) ou aprovar é decisão humana.
4. **Sem suporte a subagente no ambiente:** pare no checkpoint do passo 1 e avise o usuário para rodar `revisar-proposta` em uma sessão nova (o worker faz isso sozinho ao ler o handoff).
