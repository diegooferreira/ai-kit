# {{name}} — Contrato Multi-IA (OpenSpec SDD)

- **Fonte única de configuração:** `.ai/project.yaml` (comandos, stacks, caminhos, automação e limites).
- **Modo de IA:** `{{mode}}`.
- **Stacks:** {{stacks}}.
- **Mapa da aplicação:** `APPLICATION_MAP.md` (consulte antes de buscar arquivos no disco).
- **Memória técnica e ADRs:** `docs/memoria-tecnica.md` e `docs/decisoes.md`.
- **Fluxo:** `openspec-explore` (se ambíguo) → `openspec-propose` (encerra rodando `revisar-proposta` em subagente limpo) → ajustes escolhidos pelo usuário via `openspec-update-change` (revisa de novo) ou aprovação → `/aplicar-change` → `homologar-change` → homologação humana → `concluir-change`. Cada etapa grava o frontmatter do `handoff.md`; o worker lê só ele para decidir o próximo passo.
- **Paradas humanas (únicas):**
  1. Dúvida bloqueante na exploração (ou sempre, se `automation.explore: ask`).
  2. Revisão da proposta: o usuário escolhe quais bloqueantes/importantes/sugestões aplicar ou aprova (Telegram; aprovação de `risk: high` só no PC via `ai-kit worker approve`). Ajuste de proposta nunca é automático.
  3. Homologação humana: botão "✅ Itens humanos validados" no Telegram dispara o fechamento (`concluir-change` → `ai-kit close`), exceto `risk: high` (PC).
- Todo o resto é automático; a autocorreção da homologação segue o circuito de `automation.max_auto_fix`. Falha além do limite → `status: BLOQUEADA`, `gate: human`.
- **Anti-vibe-coding:** proibido editar código sem change aprovada, enfraquecer testes ou arquivar sem `ai-kit telemetry` + revisão humana.
