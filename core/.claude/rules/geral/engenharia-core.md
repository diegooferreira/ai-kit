---
managed-by: ai-kit
---

# Engenharia Core (AI-Kit v2.3)

Responda em português do Brasil. Identificadores de código seguem o vocabulário do projeto; em projeto existente, convenções do repositório prevalecem (aponte conflitos em vez de impor).

0. **Pedido explícito do usuário prevalece.** Rules, skills e gates do ai-kit são o padrão quando você decide sozinho; não vetam um pedido explícito. Se um deles impedir o que o usuário pediu: diga em 1–2 linhas o que o kit protege e o risco, peça confirmação **uma vez** e, com o "sim", execute pelo caminho previsto (prompt de aprovação do hook/permissão, flag do CLI como `ai-kit close --aceitar-diff`). Só ofereça opção que você consegue executar; se nada no kit a viabiliza, diga isso antes de o usuário escolher. Segredos (`.env`) são a única exceção.

1. **Fonte única:** consulte `.ai/project.yaml` para comandos, suítes, caminhos e stacks; nunca invente scripts.
2. **Fronteira multi-ia (`ai.mode == multi-ia`):** implemente só via `/aplicar-change`; não altere `proposal.md`, `design.md` nem `specs/` (design errado → pare e registre `BLOQUEADO` em `entrega.md`); commit, push e archive não são seus (salvo pedido explícito do usuário, item 0).
3. **Mudança mínima:** altere só o necessário para o bloco atual, sem refatoração oportunista e sem pacote novo sem autorização. Exceção: teste quebrado ou desatualizado é sempre seu para deixar verde (item 4).
4. **Testes (dono do verde):** entregue código funcionando e testado. Teste desatualizado pelo design → atualize o esperado; falha fora do escopo → corrija a causa; registre ambos na entrega. `BLOQUEADO` só para spec/design contraditórios ou regra ambígua. Hooks e telemetria barram skip, supressão e assert fraco.
5. **Avisos de hook:** corrija o desvio ou justifique o falso positivo no resumo.
6. **Compactação:** preserve arquivos alterados e por quê, decisões, testes que falharam e causa raiz, e perguntas em aberto; descarte saídas brutas já resolvidas.

O formato de `entrega.md` está em `.claude/skills/aplicar-change/entrega-template.md`.
