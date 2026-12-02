# Como executar o refactor v2.3

Tudo roda na mesma janela do Claude Code CLI, aberta em `D:\Projetos\ai-kit-studio`, **um pacote por vez**.
Cada pacote faz o próprio commit, então dá para desfazer um sem perder os outros.

## Antes de começar (uma vez)
No Claude, digite:
```
!git checkout -b refactor/v2.3
```
(o `!` roda o comando direto no terminal, sem gastar token do modelo)

Dica: aperte `Shift+Tab` até aparecer **accept edits** para não aprovar cada edição. Comandos (node, git) ainda pedem confirmação.

## Para cada linha da tabela, na ordem
1. `/clear` (sessão limpa = menos tokens)
2. `/model` e escolha o modelo da tabela. Se a sua versão mostrar ajuste de esforço (no próprio `/model` ou em `/effort`), use o da tabela; se não mostrar, ignore.
3. Digite: `Execute docs/refactor-v2.3/<arquivo>`
4. Leia o retorno (≤ 10 linhas). Se disser OK, vá para a próxima linha. Se listar pendência, anote e siga (a revisão final pega).

| # | Arquivo | Modelo | Esforço | O que faz |
|---|---|---|---|---|
| 1 | `P1.md` | Sonnet | médio | Telemetria que vê arquivos novos + `ai-kit lint-diff` |
| 2 | `P3.md` | Sonnet | médio | Hooks mais leves, log em `.tmp/`, proteção via Bash |
| 3 | `P4.md` | Sonnet | médio | Rules/skills enxutas + template de handoff |
| 4 | `P2.md` | **Opus** | **alto** | Worker: roteador por handoff, aprovações, autocorreção, retomada pós-cota |
| 5 | `P5a.md` | Sonnet | alto | Sync/doctor: settings por composição, YAML, lock, globs |
| 6 | `P5b.md` | Sonnet | médio | Studio com token + templates em arquivo |
| 7 | `P6.md` | Sonnet | médio | `ai-kit close` (fechamento determinístico) |
| 8 | `P7.md` | Sonnet | baixo | Testes do kit (`npm test`) |
| 9 | `P8.md` | Haiku | baixo | README, CHANGELOG, versão 2.3.0 |
| 10 | `revisao-final.md` | Opus | médio | Confere tudo contra os contratos (não edita) |

Se a revisão final listar desvios: `/clear`, Sonnet médio, e digite `Corrija os desvios listados: <cole a lista>. Leia docs/refactor-v2.3/contratos.md. Commit ao final.`

## Se um pacote sair ruim
```
!git log --oneline -5
!git revert <hash-do-commit>
```
Depois rode o pacote de novo.

## Depois de tudo
1. Merge na main:
   ```
   !git checkout main
   !git merge --no-ff refactor/v2.3
   ```
2. Em cada projeto (ex.: monitoramento), numa branch: adicione as chaves novas no `.ai/project.yaml` (modelo em `templates/project.yaml`; o mínimo é `automation:`) e rode
   `ai-kit sync --prune --target .` e `ai-kit doctor --strict --target .`
3. Reinicie o worker: pare o `ai-kit worker start` (Ctrl+C) e inicie de novo.
