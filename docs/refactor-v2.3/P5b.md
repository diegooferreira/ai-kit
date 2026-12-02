# P5b — Studio seguro e templates como arquivos
Leia `docs/refactor-v2.3/contratos.md` antes. IDs: A-08, A-26, A-28.

Arquivos: `bin/ai-kit-studio.cjs`, `studio/index.html`; novos `templates/project.yaml`, `templates/AGENTS.md`, `templates/CLAUDE.md`, `templates/modelos.md`.

1. Segurança: token aleatório por start, injetado no HTML servido e exigido em todo PUT/POST/DELETE (header `X-Studio-Token`); recuse `Origin` diferente de `http://127.0.0.1:<porta>` e `Host` diferente de `127.0.0.1:<porta>`/`localhost:<porta>`; exija `Content-Type: application/json`.
2. Templates como arquivos: `project.yaml` no contrato v2.3 (com `automation`, `suites`, `reviewers`, `guardrails`, `permissions`, `roots`); `CLAUDE.md` = título + `@AGENTS.md` + comentário "fatos deste repo que nenhuma rule cobre"; `AGENTS.md` com o fluxo e as 3 paradas humanas do contrato. Rota `GET /api/templates` com substituição de `{{name}}`, `{{mode}}`, `{{stacks}}`, `{{build}}`, `{{test}}`, `{{lint}}`. Remova `buildProjectYaml`, `buildAgentsMd`, `buildClaudeMd`, `buildModelosMd` do JS e use a rota.

Verificação: `node --check`; subir o Studio com `--no-open` e testar com `curl`: sem token → 403; `Origin: http://evil.com` → 403; com token e Origin certo → 200; `/api/templates` devolve os 4 arquivos.
Commit conforme contratos.md.
