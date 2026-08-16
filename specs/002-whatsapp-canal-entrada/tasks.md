# Tasks — Canal de Entrada WhatsApp

**Feature**: `002-whatsapp-canal-entrada` | **Date**: 2026-08-16

Estado em 16/08/2026: **US1, US2, US3 e US4 entregues e verificadas**. O que resta depende de
uma instância real do provedor ou pertence às fases seguintes do roadmap.

---

## Fase 0 — Fundação

| # | Tarefa | Estado |
|---|---|---|
| T001 | Tabelas `conversas` e `mensagens` com migração idempotente em `db.js` | ✅ |
| T002 | Índice único `(provedor, instancia, telefone)` — mesma conversa por número | ✅ |
| T003 | Índice único `(conversa_id, externo_id)` — base da idempotência | ✅ |
| T004 | Contrato do adaptador em `whatsapp/provider.js` | ✅ |
| T005 | Adaptador Evolution (`whatsapp/evolution.js`): normalização e status | ✅ |
| T006 | Autenticação do webhook por segredo, em tempo constante | ✅ |
| T007 | Variáveis `WHATSAPP_*` documentadas em `.env.example` | ✅ |

## US1 — Conversa aparece no CRM (P1)

| # | Tarefa | Estado |
|---|---|---|
| T008 | `POST /api/webhooks/whatsapp/:provedor` com resposta imediata + processamento assíncrono | ✅ |
| T009 | Rate limit próprio do webhook, fora da cota da interface | ✅ |
| T010 | `conversas-service.registrarRecebida` — cria/atualiza conversa, ignora repetido | ✅ |
| T011 | Descarte de grupo e broadcast na normalização | ✅ |
| T012 | Conversa arquivada volta à fila ao receber mensagem nova | ✅ |
| T013 | `GET /api/conversas` e `/api/conversas/:id/mensagens` autenticados | ✅ |
| T014 | Tela **Conversas**: fila, filtros por estado, prévia e contadores | ✅ |
| T015 | Aviso na aba com o tamanho da fila | ✅ |

## US2 — Conversa vira lead (P2)

| # | Tarefa | Estado |
|---|---|---|
| T016 | Reconhecimento de cliente por sufixo de 8 dígitos → `cliente_sugerido` | ✅ |
| T017 | `POST /api/conversas/:id/handoff` — cria cliente e importa histórico | ✅ |
| T018 | Importação preserva a data original de cada mensagem | ✅ |
| T019 | Mídia sem legenda vira linha descritiva no histórico | ✅ |
| T020 | `POST /api/conversas/:id/vincular` — cliente existente | ✅ |
| T021 | Arquivar / desarquivar | ✅ |
| T022 | Modal da conversa com histórico e as três ações | ✅ |
| T023 | Formulário de handoff pré-preenchido | ✅ |
| T024 | Handoff repetido recusado com `409` | ✅ |

## US3 — Configuração do canal (P3)

| # | Tarefa | Estado |
|---|---|---|
| T025 | `GET /api/canal/whatsapp` — só o que não é segredo, admin | ✅ |
| T026 | `POST /api/canal/whatsapp/testar` — consulta o provedor | ✅ |
| T027 | Tela **Canal WhatsApp** com estado, endereço de webhook e teste | ✅ |

## US4 — Agente de IA na fila (P4)

| # | Tarefa | Estado |
|---|---|---|
| T028 | 4 ferramentas MCP de conversa | ✅ |
| T029 | Autoria derivada da credencial (`created_by = 'ia'`) verificada | ✅ |

## LGPD e documentação

| # | Tarefa | Estado |
|---|---|---|
| T030 | Export do cliente passa a incluir conversas e mensagens | ✅ |
| T031 | Exclusão do cliente remove conversas e mensagens vinculadas | ✅ |
| T032 | `openapi.yaml` com as 10 rotas novas e os schemas | ✅ |
| T033 | `README.md` — seção do canal, telas e endpoints | ✅ |
| T034 | `docs/MCP.md` — 15 ferramentas | ✅ |
| T035 | `seed.js` com conversas de exemplo | ✅ |
| T036 | `quickstart.md` — roteiro de verificação | ✅ |

---

## Pendente — depende de instância real

| # | Tarefa | Bloqueio |
|---|---|---|
| T037 | Validar o formato real do payload contra uma instância Evolution em produção | Precisa de instância contratada |
| T038 | Testar o teste de conexão contra o servidor real | idem |
| T039 | Confirmar o comportamento de reenvio do provedor sob falha | idem |
| T040 | Adaptador Z-API | Só quando houver motivo concreto de troca (YAGNI) |

## Fora de escopo desta fase (roadmap)

| Item | Fase |
|---|---|
| Transcrição de áudio e resumo por IA | F2 |
| Envio de mensagens pelo CRM | F3 |
| Campanhas e consentimento efetivo | F4 |
| Download e armazenamento de mídia | quando houver necessidade concreta |
