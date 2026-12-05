# ai-kit v2.4.0 — Biblioteca Central Multi-IA + Studio (+ Worker Telegram opcional)

Repositório centralizado de skills, subagentes, rules modulares (`paths:`), hooks `.cjs` anti-vibe-coding, stack packs e **AI-Kit Studio** (painel web local). Opcionalmente, o **AI-Kit Worker** (Telegram, Claude Code CLI + Antigravity CLI em `git worktree` isolado).

> **O fluxo roda sempre na IA local (VS Code ou CLI), guiado pelas rules/skills e pelo `ai-kit` CLI.** O Worker é só uma extensão para acompanhar e decidir fora do PC: se você não o ligar, nada muda no fluxo; se ligar, ele apenas repassa suas decisões para o mesmo fluxo. Nenhuma etapa depende dele.

> **Zero dependências externas** — roda 100% com módulos nativos do Node.js (>= 18).

---

## 1. Instalação Única na Máquina (Windows PowerShell)

Clone ou extraia o kit em `D:\Projetos\ai-kit-studio` e registre o comando global:

```powershell
cd D:\Projetos\ai-kit-studio
npm link
ai-kit --help
```

O `npm link` aponta o comando global para a pasta do kit. Para atualizar o kit, basta atualizar o código dessa pasta (por exemplo, `git pull`), sem rodar o `npm link` de novo.

Para abrir o painel visual de gestão, edição de skills/rules, orçamento de tokens e gerador de templates/prompts:

```powershell
ai-kit studio
```

---

## 2. Setup Único do Worker Telegram (opcional, 1ª vez)

Só se você quiser acompanhar fora de casa. Pule esta seção para usar o kit só no VS Code/CLI.

Modelo adotado: **1 Bot + 1 Supergrupo Privado com Tópicos** (um tópico por projeto + `#geral`).

A configuração e o estado ficam salvos em **`<ai-kit>\.worker-data\`** (dentro da pasta do kit, fora do `C:\Users`, mas protegido no `.gitignore` para nunca commitar o token do Telegram).

### No Telegram (~3 minutos)
1. Abra o **`@BotFather`**, envie `/newbot` e guarde o **Token HTTP**.
2. Ainda no **`@BotFather`**, envie `/setprivacy` → selecione o seu bot → **`Disable`** (permite responder perguntas do `openspec-explore` em texto normal no tópico).
3. Crie um **Novo Grupo privado** contendo apenas **você e o bot** (ex.: `AI-Kit Control`).
4. Em **Editar Grupo** → ative **Tópicos (Fórum)**.
5. Em **Administradores** → promova o bot a **Admin** (com permissão para **Fixar Mensagens**).
6. Crie o tópico `#geral` e um tópico para cada projeto (ex.: `#qas`, `#contab-tools`, `#monitoramento`).

### No PowerShell
```powershell
ai-kit worker setup-telegram
```
1. Cole o **Token HTTP** do `@BotFather`.
2. Com o wizard escutando, envie no Telegram:
   - No tópico `#geral`: `/registrar geral`
   - Em cada tópico de projeto: `/registrar <slug> <caminho-completo>`
     *(Ex.: `/registrar monitoramento D:\Projetos\monitoramento`)*
3. Pressione `Ctrl+C` ao terminar.
4. Valide o ambiente e ligue o daemon:

```powershell
ai-kit worker doctor
ai-kit worker start
```

> **Dica Windows:** nas configurações de energia, deixe **Suspender (Sleep) = Nunca** na tomada (pode desligar só o monitor).

---

## 3. Checklist: Configurar um Projeto Novo (Greenfield)

### Passo 1 — Estrutura e sincronização do kit
```powershell
mkdir meu-projeto
cd meu-projeto
git init
mkdir .ai, docs, docs\fila, .claude\rules\dominio -Force

# Inicializa OpenSpec
openspec init

# Sincroniza Core + Stack Packs desejados (veja `ai-kit list-stacks`)
ai-kit sync --mode multi-ia --stacks dotnet,react,postgresql,docker --target .
```

### Passo 2 — Arquivos mínimos obrigatórios na raiz e em `.ai/`
*(Dica: o `ai-kit studio` na aba **Projeto Novo** gera todos esses arquivos prontos para copiar com 1 clique.)*

1. **`.ai/project.yaml`** — contrato com `ai.mode`, `stacks`, `paths`, `commands`, `limits` e as chaves de automação (ver seção 4.1).
2. **`.ai/modelos.md`** — matriz de tiers (`T1_ARQUITETO`, `T2_CONSTRUTOR`, `T3_OPERADOR`).
3. **`AGENTS.md`** (≤ 60 linhas) e **`CLAUDE.md`** (≤ 30 linhas).
4. **`.gitignore`** — garantir obrigatoriamente `.env`, `.env.*`, `!.env.example`, `.tmp/`, `.ai-kit-backup/` e `.worktrees/`.
5. **Macro-fundações em `docs/`** — `APPLICATION_MAP.md`, `docs/plano.md`, `docs/decisoes.md`, `docs/memoria-tecnica.md`, `docs/pendencias.md` e `docs/regras-de-negocio.md`.

### Passo 3 — Validar e fazer o commit inicial
```powershell
ai-kit doctor --strict --target .
git add .
git commit -m "chore: bootstrap inicial com ai-kit v2.3"
```

### Passo 4 — Plugar o novo projeto no Worker Telegram
1. Crie um novo tópico no Supergrupo (ex.: `#meu-projeto`).
2. Rode `ai-kit worker setup-telegram` (aperte `Enter` para manter o token atual) e envie no novo tópico:
   `/registrar meu-projeto D:\Projetos\meu-projeto`
3. Pressione `Ctrl+C` e reinicie `ai-kit worker start`.

---

## 4. Checklist: Adotar em Projeto Existente (Brownfield)

Nunca migre direto na `main`. Use uma branch dedicada e `--adopt`:

```powershell
cd D:\Projetos\projeto-existente
git checkout -b chore/adotar-ai-kit

# 1. Simule primeiro sem gravar nada
ai-kit sync --adopt --dry-run --mode multi-ia --stacks dotnet,react,mariadb --target .

# 2. Aplique (faz backup de arquivos customizados em .ai-kit-backup/)
ai-kit sync --adopt --mode multi-ia --stacks dotnet,react,mariadb --target .

# 3. Veja o que falta ajustar (.ai/project.yaml, AGENTS.md, CLAUDE.md, .gitignore)
ai-kit doctor --target .
```

Após criar/ajustar `.ai/project.yaml`, `APPLICATION_MAP.md` e as regras de domínio em `.claude/rules/dominio/*.md` (sempre com frontmatter `paths:` obrigatório — prompt pronto disponível na aba **Projeto Existente** do `ai-kit studio`):

```powershell
# 4. Limpa órfãos antigos e valida no modo estrito
ai-kit sync --prune --target .
ai-kit doctor --strict --target .
```

Garanta `.tmp/`, `.ai-kit-backup/` e `.worktrees/` no `.gitignore`, revise o diff, faça o merge na `main` e registre o tópico no Telegram.

### 4.1 Chaves de `.ai/project.yaml` (v2.3)

```yaml
automation:
  explore: ask            # ask | auto (auto segue para propose se não houver dúvida bloqueante)
  max_auto_fix: 1         # rodadas automáticas de correção na homologação (proposta nunca é automática)
  close: telegram         # só worker opcional: pc | telegram (risk high sempre pc). No PC, close é sempre permitido
  resume_on_quota: true
commands:
  build: "..."
  test: "..."
  lint: "..."
  sanity_build: "..."
  suites:
    api: "..."
    web: "..."
reviewers:
  - skill: revisar-ui
    paths: ["web/**"]
guardrails:
  ternary: block          # block | warn | off
permissions:
  extra_allow: ["Bash(docker compose up *)"]
roots:                    # preenche {{roots.x}} nos globs das stacks
  api: src/Api
  web: web
```

Todas as chaves acima são opcionais. Sem o bloco `automation:`, o Worker usa os padrões `explore: ask`, `max_auto_fix: 1`, `close: telegram` e `resume_on_quota: true`; declare-o só para mudar esse comportamento. O `doctor --strict` valida tipo e valor das chaves presentes. Modelo completo em `templates/project.yaml`.

O `ai-kit sync` nunca cria nem altera o `.ai/project.yaml`: ele só o lê.

> **Passar de `multi-ia` para uma única IA:** use o prompt em `ai-kit studio` > **Operações** > **Trocar o Modo de IA**. Ele serve nos dois sentidos e também ajusta projetos que já viraram mono-IA. As skills do kit que eram da outra IA passam a ser geradas na pasta da IA que ficou. Skills e regras próprias do projeto não são movidas nem apagadas: o sync as lista, e a migração delas é feita pelo prompt.

### 4.2 Migrar um projeto que já usa o ai-kit para a v2.3

**Premissa:** o projeto não tem change aberta. Conclua ou aborte (`/abortar`) as changes em andamento antes de começar, porque o formato do `handoff.md` mudou.

Não é preciso prompt nem `--adopt`. Os arquivos instalados pelo kit têm a marca `managed-by: ai-kit` e são sobrescritos pelo `sync` normal. O `--adopt` só muda o tratamento de arquivos **sem** essa marca e com conteúdo diferente do kit:

- **Sem `--adopt`:** o arquivo é pulado e aparece como `[PULADO] ... use --adopt`. Isso mostra o que você personalizou.
- **Com `--adopt`:** o arquivo é copiado para `.ai-kit-backup/` e substituído pela versão do kit.

Marque `--adopt` só se aparecer `[PULADO]` e você quiser a versão do kit. O `--adopt` e o prompt da aba **Projeto Existente** do Studio são para projetos que nunca tiveram o ai-kit (seção 4).

**Antes de tudo:**
- Pare o Worker (`Ctrl+C` no `ai-kit worker start`).
- Se o Studio estiver aberto, feche e rode `ai-kit studio` de novo, para carregar a versão nova.
- No projeto, crie uma branch: `git checkout -b chore/ai-kit-2.3`.

**Pelo Studio** (aba **Operações (CLI)**):
1. Em **Diretório do Projeto**, informe o caminho do projeto. Deixe **Modo** e **Stacks** em branco, assim eles são lidos do `project.yaml`.
2. Deixe `--prune` e `--strict` marcados e `--adopt` desmarcado.
3. Clique em **⇄ Simular Sync (Dry-Run)** e revise o que aparece como `[PULADO]` e `[REMOVIDO]`.
4. Clique em **⚡ Aplicar Sync** e depois em **▶ Rodar Doctor**.
5. O Studio não tem a opção `--drift`. Para essa verificação, rode no terminal `ai-kit doctor --drift --target <projeto>`.

**Pelo terminal** (equivalente):
```powershell
ai-kit sync --prune --dry-run --target .
ai-kit sync --prune --target .
ai-kit doctor --strict --target .
ai-kit doctor --drift --target .
```

**Depois:**
1. Se quiser mudar os padrões do Worker, adicione `automation:` (ou outra chave da seção 4.1) ao `.ai/project.yaml` e rode o doctor de novo.
2. Confira se `.tmp/`, `.ai-kit-backup/` e `.worktrees/` estão no `.gitignore`.
3. Revise o diff, faça o merge na `main` e religue o Worker com `ai-kit worker start`. Sem reiniciar, o daemon continua usando o roteador antigo.

---

### 4.3 Cobertura

```yaml
commands:
  coverage:
    api: "ai-kit coverage dotnet --suite api"
    web: "ai-kit coverage react --suite web"
roots:
  api: src/api
  web: src/web
coverage:
  floors: { critical: 100, default: 80 }
  exclude: []
```

- O relatório fica em `.tmp/cobertura/<suite>/`. Exit: `0` ok, `1` teste/build falhou, `2` não medida (o fluxo segue), `3` arquivo alterado abaixo do piso.
- Script próprio: aponte `commands.coverage` para ele. `node <script do repo>`, sem argumentos, é liberado como comando exato.
- Antes de uma change, `ai-kit doctor` aponta o que falta. Ele reduz bloqueios, mas não garante que não haverá nenhum.
- Limite conhecido: `concluir-change` atualiza o `handoff.md` já arquivado, e a leitura de `archive/` pede aprovação no Claude (intencional).

## 5. Fluxo de Change e Paradas Humanas

O fluxo roda na IA local (VS Code ou CLI): `openspec-explore` → `openspec-propose` (+ `revisar-proposta`) → `/aplicar-change` → `homologar-change` → `concluir-change`. Tudo segue sozinho, exceto **três paradas humanas**, que você resolve na própria conversa:

1. **Dúvida bloqueante na exploração** — sempre, se `automation.explore: ask`; com `auto`, só quando houver dúvida bloqueante. Responda na conversa.
2. **Aprovação da proposta** — leia a revisão; peça ajustes (`openspec-update-change`, que revisa de novo) ou aprove chamando `/aplicar-change <change>`.
3. **Homologação humana** — valide os itens `HUMANO-*` do `roteiro-teste.md` e confirme ao `concluir-change`, que roda `ai-kit close <change> --homologacao-humana "<o que validou>"` (o CLI grava `HOMOLOGADO` e a trilha em `entrega.md`).

Achados da revisão da proposta nunca são corrigidos sozinhos. Falha além do limite de correção → `status: BLOQUEADA` com `gate: human`.

**Com o Worker opcional ligado**, as mesmas paradas também podem ser resolvidas pelo Telegram: resposta em texto no tópico, botões `[✅ Aprovar Spec e Implementar]` / `[🛠 Aplicar ajustes]` e `[✅ Itens humanos validados]`. Nesse modo, falhas de build/teste na homologação recebem correção automática até `automation.max_auto_fix`, e propostas/fechamentos `risk: high` ficam restritos ao PC (`ai-kit worker approve <slug>` / `ai-kit close`).

---

## 6. Operação Fora do PC (Worker Telegram opcional)

Tudo nesta seção vale só com `ai-kit worker start` rodando. Sem ele, use o fluxo da seção 5 no VS Code/CLI.

### Comandos no Tópico do Projeto (Telegram)

| Comando / Botão | O que faz |
|---|---|
| `/fila` | Lista as próximas fatias pendentes em `docs/fila` ou `docs/plano.md`. |
| `/explorar <slug>` | Cria `git worktree` e roda `openspec-explore`; responda dúvidas em texto livre no tópico. |
| `/iniciar <slug>` | Cria `git worktree`, roda `openspec-propose` (que termina com `revisar-proposta` na mesma sessão) e envia o resumo da revisão + botões `[✅ Aprovar Spec e Implementar]` e `[🛠 Aplicar ajustes]`. |
| `/status` ou `[↻ Atualizar]` | Consulta o SO na hora: PID vivo, subagente ativo, último evento, cota 5h/7d do Claude e arquivos no worktree. |
| `[✅ Permitir 1x]` / `[❌ Negar]` | Aprovação síncrona fail-closed (timeout 15 min) quando o Claude precisa rodar algo fora da whitelist do `settings.json`. |
| `/homologar` | Roda a homologação da change e `ai-kit telemetry`, e estaciona em **`🧪 PARADO (Itens humanos a validar)`**. |
| `[✅ Itens humanos validados]` | Registra `HOMOLOGADO` e dispara o fechamento (exceto `risk: high`, que segue para o PC). |
| `/telemetria` | Executa `ai-kit telemetry` no worktree (`Diff_Hash`, `Test_integrity`, `Sensitive_touched`, `diff_stat`). |
| `/logs` | Exibe as últimas 25 linhas do agente ativo. |
| `/pausar` · `/retomar` · `/abortar` | Pausa após a etapa atual, retoma pós-cota/queda pelo `handoff.md` ou mata a árvore de processos preservando o worktree. |

### Modo Espelho Passivo (VS Code → Telegram)
Mesmo quando você inicia uma proposta ou `/aplicar-change` manualmente pelo **VS Code**, o Worker espelha automaticamente o progresso no tópico do projeto sem interferir na sua sessão local:
- Atualiza o Card fixado para `🔵 RODANDO NO VS CODE (espelhado)` com fase OpenSpec, contagem de `tasks.md` (`X/Y [x]`), subagente ativo e última ferramenta executada.
- Dispara alerta no Telegram se o VS Code ficar aguardando sua permissão, falhar, ficar sem eventos novos por 3–6 min ou atingir um marco (`AGUARDANDO_APROVACAO`, `PRONTA_PARA_HOMOLOGACAO`, `HOMOLOGADO`, `BLOQUEADA`).
- Requisito único: o projeto deve estar sincronizado com a v2.3.0 (`ai-kit sync --prune --target <projeto>`) e o `ai-kit worker start` em execução.

### Ações Exclusivas no PC (com o Worker ligado)
- **Proposta classificada como `risk: high`** (auth, permissões, multi-tenant/RLS, migrations destrutivas, financeiro/fiscal): aprovação mobile fica bloqueada. Revise `proposal.md`/`design.md` e libere com:
  ```powershell
  ai-kit worker approve <slug-do-projeto>
  ```
  Depois envie `/retomar` no tópico do Telegram.
- **Fechamento de change `risk: high`:** rode `ai-kit close <change>` no PC. Ele valida os gates, arquiva a change no OpenSpec, faz commit, `git merge --no-ff` na `main`, `git push` (se houver `origin`) e remove o worktree e a branch local.
- **Fechamento de change com `automation.close: pc`:** rode a skill **`concluir-change`** no PC, que termina em `ai-kit close`.

---

## 7. Referência Rápida da CLI

| Comando | Descrição |
|---|---|
| `ai-kit studio [--port 4789]` | Painel web local (catálogo, editor, guardrails, tokens, CLI e playbooks). |
| `ai-kit sync [--adopt] [--prune] [--dry-run] --target .` | Sincroniza Core + Stack Packs conforme `.ai/project.yaml`. |
| `ai-kit doctor [--strict] [--drift] --target .` | Valida integridade do projeto contra os padrões e guardrails. `--drift` compara os arquivos gerenciados com `.ai/ai-kit.lock.json` e com o core. |
| `ai-kit telemetry [--json] --target .` | Telemetria determinística do git (`Diff_Hash`, integridade de testes e áreas sensíveis). |
| `ai-kit lint-diff [--json] --target .` | Aplica as regras mecânicas às linhas adicionadas do diff (exit 1 se houver `block`). |
| `ai-kit start <change> [--target <dir>]` | Cria ou retoma a branch `feat/<change>` antes de editar (chamado por `openspec-propose` e `/aplicar-change`; no-op em worktree). |
| `ai-kit close <change> [--target <dir>] [--type <tipo>] [--message <resumo>] [--aceitar-diff <motivo>] [--homologacao-humana <o que validou>]` | Fechamento determinístico: gates, archive, commit, merge `--no-ff`, push e remoção do worktree. Se o trabalho estiver na `main`, move para `feat/<change>` antes. `--aceitar-diff` registra em `entrega.md` o aceite humano de um `Diff_Hash` divergente; `--homologacao-humana` registra a validação dos itens humanos feita no PC (handoff `AGUARDANDO_HUMANO` → `HOMOLOGADO`). |
| `ai-kit list-stacks` | Lista Stack Packs disponíveis com estimativa de tokens. |
| `ai-kit worker <setup-telegram\|add-project\|start\|status\|approve\|doctor>` | Gerencia o daemon local do Worker Multi-IA via Telegram. |

---

## 8. Testes do Kit

```powershell
npm test
```

Roda a suíte `node --test` (hooks, telemetria, YAML, roteador do worker, sync, lint-diff e Studio).
