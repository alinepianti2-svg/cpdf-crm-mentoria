# Phase 1 — Data Model: Canal de Entrada WhatsApp

**Feature**: `002-whatsapp-canal-entrada` | **Date**: 2026-08-16

Duas tabelas novas. Nenhuma tabela existente muda de forma destrutiva — `clientes` e `interacoes`
seguem intactas, e a ligação entre os dois mundos é a coluna `conversas.cliente_id`.

---

## Tabela `conversas`

Um fio de diálogo com um número. Existe antes de haver cliente — é justamente isso que permite a
conversa esperar na fila até alguém decidir se ela é negócio.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | INTEGER PK | |
| `provedor` | TEXT NOT NULL | `evolution` · `zapi` — de onde a conversa entrou |
| `instancia` | TEXT | qual número/instância do provedor recebeu |
| `telefone` | TEXT NOT NULL | como o provedor entrega (só dígitos, com código do país) |
| `telefone_chave` | TEXT NOT NULL | 8 últimos dígitos — usado para reconhecer cliente existente (R4) |
| `nome_perfil` | TEXT | nome que o contato exibe no WhatsApp; pode faltar |
| `cliente_id` | INTEGER FK → `clientes(id)` ON DELETE SET NULL | `NULL` até o handoff |
| `estado` | TEXT NOT NULL DEFAULT `'aberta'` | `aberta` · `vinculada` · `arquivada` |
| `consentimento` | TEXT | `optin` · `optout` · `desconhecido` — existe para F4, não usado nesta fase |
| `ultima_mensagem_em` | TEXT | ordena a fila; atualizado a cada mensagem |
| `created_at` | TEXT | |

**Unicidade**: `(provedor, instancia, telefone)` — o mesmo número no mesmo canal é sempre a mesma
conversa. É o que garante o cenário 2 da US1 (mensagem nova não cria conversa nova).

**`ON DELETE SET NULL`** em `cliente_id`: excluir um cliente (direito LGPD) não pode apagar por
tabela em cascata o registro de que a conversa existiu, nem deixar a conversa apontando para um
cliente inexistente. A exclusão do titular trata as mensagens explicitamente — ver FR-023 e a
seção de exclusão abaixo.

---

## Tabela `mensagens`

Cada mensagem trocada dentro de uma conversa.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | INTEGER PK | |
| `conversa_id` | INTEGER NOT NULL FK → `conversas(id)` ON DELETE CASCADE | |
| `externo_id` | TEXT | identificador do provedor — base da idempotência |
| `direcao` | TEXT NOT NULL | `entrada` · `saida` |
| `tipo` | TEXT NOT NULL | `texto` · `imagem` · `audio` · `documento` · `contato` · `outro` |
| `texto` | TEXT | conteúdo ou legenda; pode ser nulo em mídia sem legenda |
| `midia_url` | TEXT | referência no provedor; o CRM não baixa arquivo nesta fase |
| `status` | TEXT | `recebida` · `enviada` · `entregue` · `lida` · `falhou` (saída é F3) |
| `enviada_por` | TEXT | `contato` · `humano` · `ia` · `campanha` — auditoria |
| `timestamp` | TEXT NOT NULL | quando aconteceu, convertido do epoch do provedor |
| `created_at` | TEXT | quando o CRM registrou |

**Unicidade**: `(conversa_id, externo_id)` — é o que faz o reenvio do mesmo evento não duplicar
(FR-003, SC-002). Como o SQLite trata `NULL` como sempre distinto em índice único, mensagens sem
identificador do provedor não colidem entre si; o adaptador só omite `externo_id` quando o
provedor realmente não o envia.

---

## Estados da conversa

```
                    mensagem nova
                  ┌───────────────┐
                  ▼               │
   (nasce)──▶  aberta ──vincular/handoff──▶  vinculada
                  │                              │
              arquivar                       arquivar
                  │                              │
                  ▼                              ▼
              arquivada ──────desarquivar──────▶ (volta ao estado anterior)
                  │
                  └── mensagem nova ──▶ volta para a fila (FR-013)
```

| Transição | Gatilho | Efeito |
|---|---|---|
| — → `aberta` | primeira mensagem daquele número | cria conversa |
| `aberta` → `vinculada` | handoff ou vínculo confirmado | grava `cliente_id`; copia mensagens para `interacoes` |
| `aberta`/`vinculada` → `arquivada` | ação da pessoa ou do agente | sai da fila; reversível |
| `arquivada` → `aberta`/`vinculada` | desarquivar, **ou** mensagem nova | volta à fila porque o assunto foi retomado |

Estado é o único campo que decide o que aparece na fila. Não há exclusão de conversa pela
interface: conversa é histórico, e histórico não some por engano.

---

## Ligação com `interacoes`

No handoff, cada mensagem da conversa vira uma interação do cliente, preservando quando aconteceu:

- `interacoes.texto` recebe o conteúdo com marcação de origem (`[WhatsApp] ...`), e mídia sem
  legenda vira uma linha descritiva (`[WhatsApp] (áudio recebido)`) — o histórico não pode ter
  buraco silencioso.
- `interacoes.data` recebe o `timestamp` da mensagem, não a data do handoff: importar uma conversa
  de três semanas atrás não pode fazer parecer que tudo aconteceu hoje.
- `interacoes.gerado_por_ia` recebe `0` — a mensagem foi escrita por uma pessoa real do outro lado.
  Quem fez a **importação** ser humano ou IA fica registrado em `clientes.created_by`, derivado da
  credencial.

---

## Direitos do titular (FR-023)

| Operação | Comportamento novo |
|---|---|
| **Exportar cliente** | passa a incluir as conversas vinculadas e todas as suas mensagens |
| **Excluir cliente** | apaga as mensagens e a conversa vinculada junto do cliente — o conteúdo da conversa é dado pessoal do titular, e mantê-lo após o pedido de exclusão contrariaria o direito exercido |

A exclusão é explícita no serviço, e não por cascata do banco, justamente porque `cliente_id` é
`SET NULL`: o serviço decide o que apagar, em vez de o esquema decidir por efeito colateral.
