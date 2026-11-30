# Changelog

## 2.3.0

Refactor v2.3: fluxo de change com três paradas humanas, Worker com roteador por handoff, fechamento determinístico e testes do kit.

### Principais mudanças

- **Telemetria e lint:** `ai-kit telemetry` passa a ver arquivos novos; novo `ai-kit lint-diff` aplica as regras mecânicas às linhas adicionadas do diff.
- **Hooks:** mais leves, com log em `.tmp/` e proteção de comandos Bash.
- **Rules e skills:** enxutas; template de `handoff.md` copiado para `.claude/templates/` e `.agent/templates/`.
- **Worker:** roteador por `handoff.md` (frontmatter), aprovações (`ai-kit worker approve`), autocorreção limitada por `automation.max_auto_fix` e retomada pós-cota.
- **Sync e doctor:** settings por composição, parser de YAML sem dependências, lock de arquivos gerenciados e `ai-kit doctor --drift`.
- **Studio:** token, validação de `Origin`/`Host` e templates em arquivos.
- **Fechamento:** `ai-kit close <change>` faz gates, archive, commit, merge `--no-ff`, push e remoção do worktree.
- **Testes:** `npm test` com `node --test` cobrindo hooks, telemetria, YAML, roteador, sync, lint-diff e Studio.
- **Segurança:** o allow derivado do `project.yaml` foi endurecido (launchers, nome exato de Bash, comando de 1 token, recusa de executores de pacote com curinga).
- **Versão:** `printHelp` e o cabeçalho do `doctor` leem a versão de `package.json`.

### Impacto no projeto consumidor

O roteiro completo, pelo Studio ou pelo terminal, está no README, seção **4.2 Migrar um projeto que já usa o ai-kit para a v2.3**. Em resumo:

1. **Sem change aberta:** o `handoff.md` passa a seguir o template novo. Conclua ou aborte (`/abortar`) as changes em andamento antes do upgrade.
2. **Sincronizar o projeto** (sem `--adopt` e sem prompt: os arquivos `managed-by: ai-kit` são sobrescritos normalmente):
   ```powershell
   ai-kit sync --prune --dry-run --target .
   ai-kit sync --prune --target .
   ai-kit doctor --strict --target .
   ai-kit doctor --drift --target .
   ```
   O `--prune` remove arquivos órfãos gerenciados pelo ai-kit que saíram do plano atual.
3. **`.ai/project.yaml` (opcional):** as chaves novas `automation`, `guardrails.ternary`, `permissions.extra_allow`, `roots` e `commands.suites` são opcionais. Sem `automation:`, o Worker usa os padrões abaixo; declare o bloco só para mudar esses valores. Modelo completo em `templates/project.yaml`.
   ```yaml
   automation:
     explore: ask
     max_auto_fix: 1
     close: telegram      # pc | telegram
     resume_on_quota: true
   ```
4. **Reiniciar o worker:** pare o `ai-kit worker start` (Ctrl+C) e inicie de novo. Sem o reinício, o daemon continua com o roteador antigo. Reinicie também o `ai-kit studio`, se ele estiver aberto.
