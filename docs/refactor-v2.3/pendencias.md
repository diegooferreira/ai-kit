# Pendências entre pacotes (v2.3)

Registro de itens que um pacote encontrou mas não podia corrigir (arquivo de outro pacote).

**Regra:** o pacote que tratar uma pendência deve remover a linha correspondente deste arquivo no mesmo commit da correção. Pacote novo que deixar pendência para outro deve registrá-la aqui.

Formato: `- [ID] arquivo — descrição (origem: pacote; destino sugerido)`

## Abertas


- [MONO-1] bin/worker/orchestrator.cjs — em modo mono-IA (claude ou gemini), o Worker ainda escolhe a pasta da skill (.claude/ ou .agent/) pela IA da etapa, sem considerar ai.mode (origem: ajuste pós-P8; destino: Worker)
