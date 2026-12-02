# Auditoria ai-kit v2.2.5 (2026-11-30) — achados

Referência para os pacotes. Linhas citadas são da v2.2.5.

| ID | Sev. | Arquivo(s) | Problema | Pacote |
|---|---|---|---|---|
| A-01 | Crítico | bin/ai-kit.cjs L667-676 | Diff_Hash/Test_integrity ignoram conteúdo de untracked; porcelain colapsa dirs; maxBuffer 1MB zera o diff | P1 |
| A-02 | Crítico | orchestrator.cjs resumeProject | /retomar em 01-Explorar cai no apply | P2 |
| A-03 | Crítico | index.cjs runApprovePc; orchestrator L71/persist/L1367 | approve PC perdido (lost update) e /retomar re-propõe e zera a flag | P2 |
| A-04 | Alto | orchestrator runApplyAndQaPipeline | apply BLOQUEADO (exit 0) segue para homologar | P2 |
| A-05 | Alto | skills + git-worktree L420-490 + orchestrator L1628 | handoff.md sem contrato; fases divergentes; parse por regex/mtime | P4 + P2 |
| A-06 | Alto | papel-planejador L19, retomar-change L28 | fallback deixa agy codar sem nenhum guardrail | P4 + P1 (lint-diff) |
| A-07 | Alto (validar) | filtrar-saida-testes L75-97 | comando reescrito pode não casar allowlist; log em /tmp fora do projeto | P3 |
| A-08 | Alto | ai-kit-studio.cjs L477/L574-705 | Studio sem Origin/Host/token: CSRF em /api/cli | P5b |
| A-09 | Alto | settings.json gerenciado; deny Read(**/bin/**) | projeto não estende allow; deny .NET cega Node | P5a |
| A-10 | Médio | skills x template project.yaml x parseProjectYaml | chaves usadas não existem no template; parser raso | P5a |
| A-11 | Médio | testes/engenharia-core/implementar-bloco/revisar-codigo/rodar-testes | mesma regra 4-5x | P4 + P3 |
| A-12 | Médio | engenharia-core L19-51 | descrição de hooks + template entrega sempre carregados | P4 |
| A-13 | Médio | engenharia-core L11, papel-planejador L12-15 | preflight de tier probabilístico; trava em -p | P4 |
| A-14 | Médio | revisar-codigo, revisar-ui | gatilho vago em skill que edita | P4 |
| A-15 | Médio | aplicar-change L12 x retomar-change L42-45 | coordenador lê design/código na retomada | P4 |
| A-16 | Médio | worker resume | retomar-change nunca usado; propose/homologar recomeçam do zero | P2 |
| A-17 | Médio | settings.json hooks | worker-bridge em Pre+Post .*; toolInput completo | P3 |
| A-18 | Médio | worker-bridge L152-155; sem testes | chaves duplicadas; zero testes | P3 + P7 |
| A-19 | Médio | stacks/*.md paths | globs largos carregam rule errada | P5a |
| A-20 | Médio | verificar-regras L16-18 | ternário fixo; pega conditional types; ignora brownfield | P1 |
| A-21 | Médio | concluir-change x README §5 | fechamento sem skill no Claude; remove worktree em uso | P6 |
| A-22 | Médio | runSync L360-401 | modo gemini sem stacks | P5a |
| A-23 | Médio | auditBoundary('homologar') nunca chamado | QA não auditado | P2 |
| A-24 | Baixo (validar) | buildChangeName | data duplicada no archive | P2 |
| A-25 | Baixo | openspec-archive-change, openspec-sync-specs | caminhos redundantes de arquivar | P4 |
| A-26 | Baixo | README, studio JS, playbook HTML | 3 fontes de docs | P5b + P8 |
| A-27 | Baixo | isManagedFile, doctor | sem lock/versão; managed por substring | P5a + P3 |
| A-28 | Baixo | template CLAUDE.md | repete engenharia-core; não importa AGENTS.md | P5b |
| A-29 | Baixo | settings deny | bypass via Bash (sed -i, cat .env) | P3 |
| A-30 | Baixo (validar) | settings env | ENABLE_STOP_REVIEW desconhecida | P3 |
| B-01 | — | worker | retomada automática pós-cota | P2 |
| B-02 | — | worker + skills | autocorreção limitada (max_auto_fix) | P2 + P4 |
| B-03 | — | handoff | handoff como roteador (next/gate) | P2 + P4 |
| B-04 | — | project.yaml | paradas humanas declaradas (automation.*) | P2 + P5a |
| B-05 | — | sync | allowlist derivada de commands.* | P5a |
| B-06 | — | worker + skills | revisar-proposta em sessão separada | P2 + P4 |
