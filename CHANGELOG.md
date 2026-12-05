# Changelog

## 2.4.0

Medir cobertura deixa de bloquear a change.

- **`commands.coverage` (por suíte) e `coverage:` (pisos, grupo crítico, exclusões)** em `.ai/project.yaml`. Padrão: 100% das linhas em UseCases, Services e Validators; 80% no restante.
- **`ai-kit coverage <dotnet|react>`:** roda os testes, une os relatórios, grava em `.tmp/cobertura/<suite>/` e imprime totais, falhas, percentual por grupo e arquivos alterados abaixo do piso. Exit: `0` ok, `1` teste/build falhou, `2` não medida, `3` alterado abaixo do piso.
- **Skills e `rodar-testes`:** medem só por `commands.coverage`; proibido criar script ou ler `TestResults/`. `não medida` segue o fluxo.
- **Permissões:** o `allow` é derivado de `commands.coverage` (`node <script do repo>` só como regra exata). Passam a ser liberados `ai-kit start`, `git ls-files` e as auditorias de dependências somente leitura. Nenhuma regra de `deny` mudou.
- **Hook `filtrar-saida-testes`:** não reescreve comandos de cobertura.
- **`ai-kit doctor`:** avisa sobre cobertura sem comando/coletor/permissão e sobre passos de skills impedidos por `deny`/`ask`.
- **`ai-kit sync`:** projeto com `scripts/testes-cobertura.{cjs,mjs,js}` e sem `commands.coverage` ganha `coverage.all` apontando para ele.
- **`homologar-change`:** deixa claro o que as permissões e hooks não permitem. `implementar-bloco` passa a ter a ferramenta `LSP`.

### Impacto no projeto consumidor

Rode `ai-kit sync --target .` e depois `ai-kit doctor --target .`. Sem script próprio, adicione `commands.coverage` como o doctor sugerir e declare `roots.<suite>` quando a suíte não estiver na raiz. `.NET` precisa de `coverlet.collector` ou `coverlet.msbuild`; React, de `@vitest/coverage-v8` ou `-istanbul`.

## 2.3.2

- **`ai-kit close` com `.tmp/` ou `.worktrees/` no `.gitignore`:** o `git add` não aborta mais. As duas pastas continuam fora do commit, mesmo sem estarem no `.gitignore`.
- **Close retomável:** se a change já está em `openspec/changes/archive/`, rodar `ai-kit close <change>` de novo continua do commit ou do merge. Falhas depois do archive informam o passo e como retomar.
- **Close após `ai-kit start` sem worktree:** a branch principal deixa de ser confundida com a `feat/<change>` atual, e a change é integrada.

## 2.3.1

Correções de fechamento de change e de precedência do pedido humano.

- **Pedido explícito do usuário prevalece:** nova regra em `engenharia-core.md` (item 0), `papel-planejador.md` e `AGENTS.md`. Rules, skills e gates são o padrão quando a IA decide sozinha; com pedido explícito, a IA avisa o risco, confirma uma vez e executa pelo caminho previsto. Só oferece opção que consegue executar.
- **Nada de veto que a aprovação não destrava:** o hook `proteger-arquivos` passa de `deny` para `ask` em arquivo `managed-by: ai-kit` e em artefato OpenSpec protegido. No `settings.json`, as regras de papel multi-IA (`git commit`, `git push`, `openspec archive`, `ai-kit close`, edição de proposal/design/specs) e as leituras de `archive/` e `.ai-kit-backup/` também viram `ask`. `deny` fica para segredo (`.env`, chaves), saída de build e `paths:` ausente em `rules/dominio/`.
- **Branch por change:** novo `ai-kit start <change>` cria ou retoma `feat/<change>`. `openspec-propose` (passo 0) e o Gate de Entrada do `/aplicar-change` o chamam. O `ai-kit close` deixa de recusar trabalho feito na `main`: move-o para `feat/<change>` e segue com commit, merge e push.
- **`Diff_Hash` ignora Markdown:** sincronizar docs no `concluir-change` depois da homologação não quebra mais o gate 2. O gate ainda aceita o hash antigo (com `.md`) de changes homologadas na v2.3.0.
- **`ai-kit close --aceitar-diff "<motivo>"`:** quando o usuário autoriza um delta pós-homologação, o CLI regrava o `Diff_Hash` e registra o aceite em `entrega.md` (seção "Aceites humanos"). A IA não precisa editar o arquivo à mão.
- **Worker é opcional, nunca a fonte das regras:** o fluxo inteiro roda na IA local (VS Code/CLI) guiado por rules/skills e pelo `ai-kit` CLI; o Worker Telegram só repassa decisões do usuário quando ligado. `AGENTS.md`, README, `handoff.md` (template) e skills deixam de tratar o Telegram como canal padrão.
- **`ai-kit close --homologacao-humana "<o que validou>"`:** fecha a lacuna em que só o botão do Telegram gravava `HOMOLOGADO` quando havia itens `HUMANO-*`. No PC, `concluir-change` confirma com o usuário e o CLI grava `HOMOLOGADO` no handoff e a trilha em `entrega.md`.
- **`concluir-change`:** novo passo 0 (conferir `git status` e perguntar se houver arquivo que não é da change), docs só em `.md` e opções executáveis quando um gate falha.

### Impacto no projeto consumidor

Rode `ai-kit sync --target .` para receber hooks, settings, rules e skills novos. O hook antigo bloqueia `entrega.md` e `handoff.md` (herdaram `managed-by` do template); a versão sincronizada os libera.

## 2.3.0

Refactor v2.3: fluxo de change com três paradas humanas, Worker com roteador por handoff, fechamento determinístico e testes do kit.

### Principais mudanças

- **Telemetria e lint:** `ai-kit telemetry` passa a ver arquivos novos; novo `ai-kit lint-diff` aplica as regras mecânicas às linhas adicionadas do diff.
- **Hooks:** mais leves, com log em `.tmp/` e proteção de comandos Bash.
- **Rules e skills:** enxutas; template de `handoff.md` copiado para `.claude/templates/` e `.agent/templates/`.
- **Worker:** roteador por `handoff.md` (frontmatter), aprovações (`ai-kit worker approve`), autocorreção limitada por `automation.max_auto_fix` e retomada pós-cota.
- **Revisão da proposta:** `openspec-propose` e `openspec-update-change` terminam rodando `revisar-proposta` na mesma sessão (sem subagente), em qualquer canal (CLI, IDE ou Telegram). Ajustes da proposta nunca são automáticos: o usuário escolhe o que aplicar (botão `🛠 Aplicar ajustes` no Telegram) ou aprova. `max_auto_fix` passa a valer só para a homologação.
- **Aplicar change (dono do verde):** `aplicar-change` e `implementar-bloco` não pausam mais por teste antigo desatualizado pelo design nem por falha fora do escopo: atualizam o esperado/corrigem a causa e registram em `entrega.md` (nova seção "Testes e código fora do escopo ajustados"). `BLOQUEADO` fica só para spec/design contraditórios, regra ambígua ou pacote novo. O Gate de Entrada deixa de pedir aprovação quando o `handoff.md` registra a revisão da proposta sem bloqueantes; rodar o comando é a aprovação.
- **Sync e doctor:** settings por composição, parser de YAML sem dependências, lock de arquivos gerenciados e `ai-kit doctor --drift`.
- **Modo único (`claude` ou `gemini`):** o sync passa a gerar também as skills do kit que eram da outra IA e, se sobrarem arquivos do projeto na pasta antiga, as lista em um aviso. O Studio ganha os prompts de troca de modo e de ajuste de projetos que já viraram mono-IA.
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
