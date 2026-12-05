---
name: aplicar-change
description: Orquestra a implementação de uma change do OpenSpec bloco a bloco em subagentes limpos, valida cada bloco com rodar-testes + telemetria determinística, executa verificação final e gera entrega.md + handoff.md. Use no lugar do /opsx:apply.
managed-by: ai-kit
tier_ideal: T2_CONSTRUTOR
esforco_ideal: medium
fallback_cota: T2_CONSTRUTOR
---

# Skill: aplicar-change

Você é o **coordenador** na conversa principal. **Nunca implemente código nem leia `proposal.md`, `design.md`, `specs/` ou arquivos de código**: cada bloco vai para o subagente `implementar-bloco` (contexto limpo). **Subagente não lança subagente**: `rodar-testes` e o subagente de revisão são chamados sempre por você.

## Regras do Coordenador
- **Sempre sequencial:** execute **1 bloco por vez** (nunca em paralelo, pois blocos alteram os mesmos arquivos).
- **Critério de bloco concluído:** (1) todas as tarefas do bloco estão `[x]` no `tasks.md`; (2) `rodar-testes` devolveu `PASSOU` para as suítes tocadas (cruzando `Suites_tocadas` com `ai-kit telemetry --target .`); e (3) `Test_integrity: OK`.
- **`SEM SUÍTE`:** aceito apenas quando a parte do projeto ainda não possui projeto/configuração de teste **e** o bloco não pedia criá-lo. Todo `SEM SUÍTE` aceito deve ir para `entrega.md`.
- **Circuit breaker (máx. 1 retry):** cada bloco tem a execução inicial e **no máximo 1 relançamento** (falha de teste, item `[ ]` restante ou resposta a `BLOQUEADO`). Na 2ª falha, pare, relate ao usuário e aguarde. Nunca entre em laço.
- **Dono do verde:** a change entrega código funcionando e testado, para a próxima partir de base 100% verde. Falha de teste, inclusive anterior à change ou fora do escopo, e teste antigo desatualizado pelo design **não são `BLOQUEADO`** nem motivo de perguntar: o `implementar-bloco` atualiza o esperado/corrige a causa e registra em `Observacoes`. Você consolida isso em `entrega.md` (seção "Testes e código fora do escopo ajustados"). Só pergunte ao usuário por dúvida de regra de negócio, spec/design contraditórios ou pacote novo.
- **Cobertura:** só por `commands.coverage`, via `rodar-testes`. **Proibido** criar script temporário ou ler `TestResults/`/`coverage/` (vale para os subagentes). `não medida` não bloqueia: registre o motivo em `entrega.md` e siga. Arquivo alterado abaixo do piso é `FALHOU` (escrever os testes que faltam, dentro do retry).
- **Limites de papel:** não gere `roteiro-teste.md`, não arquive, não faça commit nem push por iniciativa própria (pedido explícito do usuário prevalece; ver `engenharia-core.md`, item 0).

## Gate de Entrada
1. Identifique a change (argumento informado; senão rode `openspec list --json` — se houver só 1 ativa, use-a; senão pergunte).
2. Leia `.ai/project.yaml` e `openspec/changes/<change>/handoff.md`. Rode `ai-kit start <change>` (garante a branch `feat/<change>` se a change chegou na principal; no-op em branch/worktree dedicada).
3. Rode `ai-kit doctor --target .` e mostre ao usuário, em até 5 linhas, os avisos de cobertura e permissões. **Aviso não interrompe a change.**
4. Confirme que a change pode ser implementada. **Chamar `/aplicar-change` é a decisão humana de aprovar**; `approved` no handoff é do worker e não é exigido aqui. Siga sem perguntar quando o `handoff.md` registrar que a revisão da proposta rodou **sem bloqueantes** (stage `03-revisar` no Histórico ou no frontmatter, com `next.skill: aplicar-change`), ou quando for continuação (bloco anterior concluído, `stage: 04-aplicar`) ou devolução do QA. **Pare e pergunte** apenas se o handoff não tiver registro da revisão da proposta, ou se a revisão registrou bloqueantes (`next.ia: humano`/`openspec-update-change`). Ao seguir, acrescente 1 linha no Histórico do `handoff.md` (`04-aplicar iniciado manualmente`), sem gravar `approved` nem `attempts`.
5. Mapeie os blocos via `grep -n '^## \|^- \[' openspec/changes/<change>/tasks.md` (sem ler o arquivo inteiro). Mostre 1 linha por bloco (`feito` | `pendente`).

## Loop de Implementação (todos os blocos pendentes exceto `Verificação`)
Para cada bloco pendente, em ordem:
1. Chame `implementar-bloco` passando:
   - nome da change e número/título do bloco;
   - `observacoes` acumuladas dos blocos anteriores desta sessão;
   - resposta do usuário (se veio de `BLOQUEADO`) ou falha do `rodar-testes` (se retry).
2. Acumule `armadilhas` (diferentes de `nenhuma`) e `observacoes` retornadas.
3. Trate o retorno na ordem:
   - `BLOQUEADO`: pare, mostre a dúvida/impedimento ao usuário e aguarde. Com a resposta, relance o bloco (consome o retry).
   - Confira via `grep` se todos os itens do bloco viraram `[x]`. Se sobrou `[ ]`, relance uma vez avisando; se persistir, pare e relate.
   - Rode `ai-kit telemetry --target .`: se `Test_integrity` acusar alerta (`skip`, supressão ou queda de assertions), relance o bloco exigindo correção imediata (consome o retry). Use a união de `Suites_tocadas` + `Suites_hint` (mapeadas em `commands.suites`) ao chamar `rodar-testes`.
   - `PASSOU` (ou `SEM SUÍTE` aceito): atualize `handoff.md` conforme `templates/handoff.md` (bloco concluído em Histórico, `status: EM_ANDAMENTO`); informe 1 linha ao usuário (`Bloco N concluído: <resumo> | testes: <resumo literal>`) e siga para o próximo bloco.
   - `FALHOU`: relance `implementar-bloco` 1 vez com o relatório literal da falha, instruindo "corrija mesmo que a falha não seja do escopo do bloco" (teste desatualizado pelo design: atualize o esperado), e rode `rodar-testes` de novo. Se falhar novamente (ou se for falha de ambiente), pare e relate.

## Verificação Final (grupo `## Verificação` do `tasks.md`)
Execute somente após todos os blocos de implementação concluírem:
1. **V.1 Suíte completa:** chame `rodar-testes` com escopo `completo`. Se falhar por código (inclusive falha fora do escopo da change), faça no máximo 1 correção via `implementar-bloco` + reteste completo; na 2ª falha (ou falha de ambiente), pare e relate.
2. **V.2 Revisão em subagente limpo:** descubra os arquivos alterados (`git status --short`). Verifique em `.ai/project.yaml` quais skills extras em `reviewers` casam com os caminhos tocados (além da obrigatória `.claude/skills/revisar-codigo/SKILL.md`). Lance **1** subagente `general-purpose` novo instruindo:
   - ler `revisar-codigo` e as skills extras aplicáveis + rules de `.claude/rules/dominio/` e `stacks/` que casem com os arquivos alterados;
   - corrigir **apenas** desvios mecânicos inequívocos de regra/padrão (se encontrar desvio de design ou regra de negócio, apenas reportar em `Para decidir` como bloqueante sem alterar comportamento);
   - não rodar suíte completa, não lançar subagentes e não editar `openspec/`.
   Se o subagente alterou algum arquivo, rode `rodar-testes` (`completo`) novamente (este resultado substitui o de V.1). Se reportou bloqueante de design/negócio, marque a entrega como bloqueada.
3. **V.3 Validação OpenSpec:** rode `openspec validate <change> --strict`. Falha de spec/design não deve ser mascarada: registre em `Divergências do design` e marque bloqueada.
4. **V.4 Telemetria, `entrega.md` e `handoff.md`:**
   - Execute `ai-kit telemetry --target .` como último comando antes de redigir `entrega.md`. Se `Test_integrity` falhar, marque a entrega como bloqueada.
   - Marque V.1–V.4 como `[x]` no `tasks.md` somente após cada item concluído.
   - Escreva `openspec/changes/<change>/entrega.md` no formato de `.claude/skills/aplicar-change/entrega-template.md` (incluindo `Diff_Hash` e `Telemetria`), **apenas com evidências reais**.
   - Atualize `handoff.md` conforme `templates/handoff.md`: `diff_hash`, `status: PRONTO`, `gate: none`, `next: { stage: 05-homologar, ia: agy, skill: homologar-change }` (ou `status: BLOQUEADA`, `gate: human`).

## Modo Manual
Se o usuário pedir explicitamente só o próximo bloco (`/aplicar-change <change> bloco`), execute apenas o primeiro bloco pendente (incluindo `rodar-testes`, `telemetry` e atualização do `handoff.md` conforme `templates/handoff.md`) e pare sem executar a `Verificação`.
