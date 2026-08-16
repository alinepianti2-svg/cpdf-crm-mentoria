# Implementation Plan: Canal de Entrada WhatsApp — Conversa vira Lead

**Branch**: `002-whatsapp-canal-entrada` | **Date**: 2026-08-16 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/002-whatsapp-canal-entrada/spec.md`

## Summary

Receber mensagens de WhatsApp no CRM por meio de um **webhook autenticado**, guardá-las em duas
tabelas novas (`conversas` e `mensagens`), e oferecer uma tela **Conversas** onde uma pessoa decide
o que vira lead. O fornecedor de WhatsApp fica atrás de um **adaptador com contrato único**
(`whatsapp/provider.js`): o payload cru do provedor é convertido para um formato interno na borda,
e nenhuma regra de negócio conhece o nome do fornecedor. A lógica de conversas mora numa camada de
serviço compartilhada por REST e MCP, como já acontece com `crm-service.js`, para que pessoas e
agentes tenham exatamente o mesmo comportamento. Nada cria lead sozinho: o handoff é sempre um ato
confirmado, humano ou de agente autenticado.

## Technical Context

**Language/Version**: Node.js 22 LTS em desenvolvimento (o projeto empacota com `node:20` no
Dockerfile), JavaScript CommonJS (`type: commonjs`); os módulos MCP seguem ESM, como já ocorre.

**Primary Dependencies**: Express 4, `better-sqlite3`, `helmet`, `express-rate-limit`, `crypto`
nativo, `zod` (já presente, usado pelo catálogo MCP). **Nenhuma dependência nova** — a chamada ao
provedor usa o `fetch` nativo do Node, e a validação do webhook usa `crypto.timingSafeEqual`.

**Storage**: SQLite via `better-sqlite3`. Duas tabelas novas (`conversas`, `mensagens`) criadas
pelo mesmo mecanismo idempotente já usado em `db.js`; nenhuma tabela existente é alterada
destrutivamente.

**Testing**: Verificação manual conforme [quickstart.md](quickstart.md) — eventos simulados no
formato do provedor enviados ao webhook por `curl`/PowerShell, cobrindo recebimento, idempotência,
recusa sem segredo, handoff e paridade MCP. O projeto não adota framework de testes automatizados;
a constituição exige verificação executada antes de concluir.

**Target Platform**: mesmo processo Express, mesmo container. O webhook precisa ser alcançável pela
internet em produção (já é, via Traefik); em desenvolvimento, eventos simulados localmente.

**Project Type**: Web service de projeto único (backend Express + frontend estático em `public/`).

**Performance Goals**: recebimento responde ao provedor em < 100 ms (grava depois); mensagem
visível na tela em < 10 s (SC-001). Volume esperado: dezenas de conversas/dia.

**Constraints**: sem framework no frontend; sem fila externa; segredos apenas no ambiente;
autenticação obrigatória em toda leitura e escrita; autoria derivada da credencial.

**Scale/Scope**: um consultor, um número conectado, centenas de conversas ao longo do tempo.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Avaliação | Status |
|---|---|---|
| **I. Simplicidade Sob Medida** | Zero dependência nova (`fetch` e `crypto` nativos). Sem fila, sem serviço extra: resposta imediata + gravação no próximo tique (R6). Frontend segue vanilla, a tela Conversas usa os mesmos padrões das telas atuais. Escopo limitado a **receber** — envio é F3, transcrição é F2, e nada disso foi antecipado. | ✅ PASS |
| **II. Segurança e Privacidade por Padrão** | Webhook exige segredo comparado em tempo constante (R2), com rate limit próprio e recusa sem gravar. Todas as rotas de conversa exigem sessão ou chave de API. Segredos só no `.env`. Prepared statements e whitelist mantidos. Export/exclusão do titular passam a cobrir conversas e mensagens (FR-023). | ✅ PASS |
| **III. Interface Dupla — Pessoas e IA** | Toda capacidade nova nasce em REST **e** MCP (4 ferramentas novas), sobre a mesma camada de serviço. O webhook é um terceiro plano — de máquina para máquina — com credencial própria, sem reaproveitar sessão nem chave de API de agente. | ✅ PASS |
| **IV. Auditoria Confiável e Autenticada** | Mensagem recebida grava `enviada_por = 'contato'`; handoff por sessão grava `humano`, por chave de API grava `ia` — sempre derivado da credencial, nunca do corpo. Conversa registra origem (provedor + instância). | ✅ PASS |
| **V. Documentação como Contrato Vivo** | `openapi.yaml`, `README.md` e `docs/MCP.md` atualizados na mesma entrega; contratos em [contracts/](contracts/). | ✅ PASS |

**Re-check após Phase 1**: mantido ✅ — o desenho detalhado não introduziu dependência, serviço nem
tabela além do previsto. A única decisão fora do padrão está registrada em Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/002-whatsapp-canal-entrada/
├── spec.md              # O quê e por quê (Phase -1)
├── research.md          # Decisões que dependiam de investigação (Phase 0)
├── plan.md              # Este arquivo (Phase 1)
├── data-model.md        # Tabelas, estados e transições (Phase 1)
├── quickstart.md        # Como verificar de ponta a ponta (Phase 1)
├── contracts/
│   ├── whatsapp-provider.md   # Contrato do adaptador de provedor
│   ├── rest-conversas.md      # Endpoints REST
│   └── mcp-conversas.md       # Ferramentas MCP
└── tasks.md             # Fatiamento executável (Phase 2)
```

### Source Code (repository root)

```text
whatsapp/
├── provider.js          # NOVO — contrato único + resolução do provedor ativo + validação de segredo
└── evolution.js         # NOVO — adaptador Evolution API: normaliza payload, testa conexão

conversas-service.js     # NOVO — regras de conversa/handoff, compartilhado por REST e MCP
crm-service.js           # ALTERADO — export/exclusão passam a considerar conversas (FR-023)
db.js                    # ALTERADO — tabelas conversas e mensagens (migração aditiva)
server.js                # ALTERADO — rotas /api/conversas/* e o webhook /api/webhooks/whatsapp/*
mcp/tools.mjs            # ALTERADO — 4 ferramentas novas de conversa
openapi.yaml             # ALTERADO — contrato público das rotas novas

public/
├── index.html           # ALTERADO — item de menu e seção da tela Conversas
├── app.js               # ALTERADO — tela Conversas e ações de handoff
└── styles.css           # ALTERADO — estilos da fila de conversas
```

**Structure Decision**: mantém o projeto único e plano da raiz, como o restante do sistema. A pasta
`whatsapp/` isola o fornecedor — é a fronteira que o SC-006 verifica: trocar de provedor deve
alterar arquivos apenas dentro dela.

## Phase 1 — Design

### Fluxo do recebimento

```
Provedor  ──POST /api/webhooks/whatsapp/:provedor──▶  valida segredo (timing-safe)
                                                          │ inválido → 401, nada gravado
                                                          ▼
                                                  responde 200 imediatamente
                                                          │
                                                  setImmediate ─▶ adaptador.normalizarWebhook()
                                                                        │ grupo/broadcast → descarta
                                                                        ▼
                                                              conversas-service.registrarRecebida()
                                                                 · acha/cria conversa por telefone
                                                                 · ignora externo_id repetido
                                                                 · arquivada → volta para a fila
```

### Fluxo do handoff

```
Tela Conversas ─▶ "Virar lead"      ─▶ POST /api/conversas/:id/handoff
                                          · crm.criarCliente(dados, autor)   ← autoria da credencial
                                          · vincula conversa ao cliente
                                          · copia mensagens → interacoes
                ─▶ "Vincular"        ─▶ POST /api/conversas/:id/vincular   (cliente existente)
                ─▶ "Arquivar"        ─▶ POST /api/conversas/:id/arquivar
```

A sugestão de vínculo (FR-011) é calculada na leitura da fila: para cada conversa em aberto, o
serviço procura cliente cujo telefone tenha o mesmo sufixo de 8 dígitos (R4) e devolve o candidato
junto da conversa. Quem decide é a pessoa — o serviço nunca vincula sozinho.

### Superfície REST

| Método | Rota | Autenticação |
|---|---|---|
| POST | `/api/webhooks/whatsapp/:provedor` | segredo do webhook (nem sessão nem chave de API) |
| GET | `/api/conversas` | sessão ou chave de API |
| GET | `/api/conversas/:id` | sessão ou chave de API |
| GET | `/api/conversas/:id/mensagens` | sessão ou chave de API |
| POST | `/api/conversas/:id/handoff` | sessão (CSRF) ou chave de API |
| POST | `/api/conversas/:id/vincular` | sessão (CSRF) ou chave de API |
| POST | `/api/conversas/:id/arquivar` | sessão (CSRF) ou chave de API |
| POST | `/api/conversas/:id/desarquivar` | sessão (CSRF) ou chave de API |
| GET | `/api/canal/whatsapp` | sessão de administrador |
| POST | `/api/canal/whatsapp/testar` | sessão de administrador |

### Ferramentas MCP (paridade — Princípio III)

`listar_conversas` · `obter_conversa` · `criar_lead_de_conversa` · `vincular_conversa`

`criar_lead_de_conversa` e `vincular_conversa` são escrita: `readOnlyHint: false`. Não recebem
`created_by` — a autoria vem da credencial, como todas as demais.

## Complexity Tracking

> Desvios do padrão que exigem justificativa registrada.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Lógica de conversas em `conversas-service.js`, e não dentro de `crm-service.js` como diz o compromisso 1 do roadmap | O compromisso existe para impedir regra de negócio escondida em webhook ou em rota — e isso é respeitado: o webhook não decide nada, só delega. Separar por domínio mantém `crm-service.js` legível (já tem ~320 linhas com o dashboard) sem quebrar a regra real, que é **uma única camada de serviço compartilhada por REST e MCP** | Concentrar tudo em `crm-service.js` somaria ~250 linhas de um domínio diferente a um arquivo que já concentra clientes, interações, funil e métricas — piorando exatamente a manutenção que o compromisso quer proteger |
| Cinco variáveis de ambiente novas (`WHATSAPP_*`), além das cinco que a constituição enumera | O canal precisa de endereço, instância, credencial e segredo de webhook; a constituição manda segredos viverem só no `.env` (R5) | Guardar cifrado no banco exigiria uma chave mestra que também moraria no `.env` — mesma dependência, mais código e mais chance de erro, sem ganho de segurança |
| Webhook é a única rota `/api` sem sessão nem chave de API | Quem chama é o provedor, que não tem como carregar credencial de pessoa nem de agente; a autenticação dele é o segredo compartilhado (R2) | Exigir chave de API do provedor não é possível: o provedor só envia o que a configuração dele permite, e a Evolution não assina requisições |
