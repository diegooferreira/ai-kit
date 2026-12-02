# P5a — Sync, doctor e stacks
Leia `docs/refactor-v2.3/contratos.md` antes. IDs: A-09, A-10, A-19, A-22, A-27, B-05.

Arquivos: `bin/ai-kit.cjs` (sync, doctor, parseProjectYaml), novo `bin/lib/yaml.cjs`, `stacks/**`, `core/.claude/settings.json` → `core/.claude/settings.base.json`.

1. `bin/lib/yaml.cjs`: subconjunto de YAML (mapas aninhados, listas em bloco e inline, strings com aspas, comentários). `parseProjectYaml` usa esse parser e mantém o export (worker e telemetria importam). O doctor valida as chaves do contrato (tipo e enum) com mensagem por chave.
2. Settings por composição: `core/.claude/settings.base.json` + `stacks/<s>/settings.fragment.json` (dotnet: allow dotnet/msbuild/vstest + deny `Read(**/bin/**)` e `Read(**/obj/**)`; node: npm/pnpm/npx; react: vitest; playwright: npx playwright test) + `permissions.extra_allow` + allow derivado de `commands.*` (`Bash(<cmd>)` e `Bash(<cmd> *)`). Em multi-ia, adicione deny `Bash(ai-kit close *)` no Claude. Saída em `.claude/settings.json` com `_managedBy`. Retire do base o que for específico de stack.
3. Globs das stacks com `{{roots.x}}`, substituídos no sync (sem valor → `**`). Corrija: node-ts (não pegar `.ts` do front), react-tailwind (tests só em `roots.web`), mariadb (sem `models/`), playwright (só `e2e/` e `*.e2e.ts`).
4. Stacks sincronizadas em todos os modos, inclusive gemini. `core/shared/templates` copiado para `.claude/templates` e `.agent/templates`.
5. Lock `.ai/ai-kit.lock.json` `{version, files: {rel: sha256}}` gravado no sync; `ai-kit doctor --drift` compara com o core. `isManagedFile` só nos primeiros 400 caracteres.
6. Doctor: aceite `permissionDecision: "allow"` condicional no filtrar-saida-testes (P3); avise se `.worktrees/` não estiver no `.gitignore`; atualize a lista de hooks obrigatórios se mudou.

Verificação: `sync --dry-run` e sync real em diretório temporário com project.yaml completo (contrato); `doctor --strict` sem erros; drift acusado após editar um arquivo gerenciado; settings gerado contém allow derivado dos commands.
Commit conforme contratos.md.
