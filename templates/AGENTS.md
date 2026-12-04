# {{name}} — Contrato Multi-IA (OpenSpec SDD)

- **Fonte única de configuração:** `.ai/project.yaml` (comandos, stacks, caminhos, automação e limites).
- **Modo de IA:** `{{mode}}`.
- **Stacks:** {{stacks}}.
- **Mapa da aplicação:** `APPLICATION_MAP.md` (consulte antes de buscar arquivos no disco).
- **Memória técnica e ADRs:** `docs/memoria-tecnica.md` e `docs/decisoes.md`.
- **Fluxo:** `openspec-explore` (se ambíguo) → `openspec-propose` (encerra rodando `revisar-proposta` na mesma sessão) → ajustes escolhidos pelo usuário via `openspec-update-change` (revisa de novo) ou aprovação → `/aplicar-change` → `homologar-change` → homologação humana → `concluir-change`. Cada etapa grava o frontmatter do `handoff.md`, que é o estado do fluxo.
- **Fonte de verdade:** estas rules/skills e o `ai-kit` CLI, executados na IA local (IDE ou terminal). O fluxo funciona inteiro sem o worker; ele é uma extensão **opcional** (Telegram) para acompanhar fora do PC e, se ligado, só repassa decisões do usuário para este mesmo fluxo. Nunca condicione um passo ao worker.
- **Paradas humanas (únicas)** — o usuário decide na conversa (ou pelo Telegram, se o worker estiver ativo):
  1. Dúvida bloqueante na exploração (ou sempre, se `automation.explore: ask`).
  2. Revisão da proposta: o usuário escolhe quais bloqueantes/importantes/sugestões aplicar (`openspec-update-change`) ou aprova chamando `/aplicar-change`. Ajuste de proposta nunca é automático.
  3. Homologação humana: o usuário valida os itens `HUMANO-*` e confirma; `concluir-change` roda `ai-kit close <change> --homologacao-humana "<o que validou>"`. Com worker ativo, o botão "✅ Itens humanos validados" faz o mesmo (exceto `risk: high`, só no PC).
- Todo o resto segue sem perguntar; a autocorreção da homologação segue o circuito de `automation.max_auto_fix`. Falha além do limite → `status: BLOQUEADA`, `gate: human`.
- **Branch por change:** `openspec-propose` (ou `/aplicar-change`, se a change chegou sem branch) roda `ai-kit start <change>` e o trabalho segue em `feat/<change>` (o worker, se ativo, usa worktree). O `ai-kit close` integra na `main` e, se encontrar o trabalho direto na `main`, move para `feat/<change>` antes.
- **Pedido explícito do usuário prevalece** sobre rules, skills e gates do kit: a IA avisa o risco, pede confirmação uma vez e executa pelo caminho previsto (prompt de aprovação ou flag do CLI). Só `.env` é veto absoluto.
- **Anti-vibe-coding:** proibido editar código sem change aprovada, enfraquecer testes ou arquivar sem `ai-kit telemetry` + revisão humana.
