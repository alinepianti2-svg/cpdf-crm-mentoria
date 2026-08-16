# Quickstart — verificar o canal de entrada de ponta a ponta

**Feature**: `002-whatsapp-canal-entrada` | **Date**: 2026-08-16

Como exercitar a feature sem depender de uma instância real do provedor: os eventos são
enviados ao webhook no mesmo formato que a Evolution API usa. É assim que a entrega foi
verificada — **36 checagens no fluxo REST + interface e 11 no MCP**, todas passando.

---

## 1. Preparar

No `.env`, o mínimo para o canal abrir:

```
WHATSAPP_PROVEDOR=evolution
WHATSAPP_WEBHOOK_SECRET=um-segredo-longo-e-aleatorio
```

Sem o segredo o webhook recusa **tudo** com `401` — de propósito. `WHATSAPP_BASE_URL`,
`WHATSAPP_INSTANCIA` e `WHATSAPP_TOKEN` só fazem falta no teste de conexão com o provedor.

```powershell
node seed.js    # inclui 3 conversas de exemplo na fila
npm start
```

---

## 2. Simular uma mensagem recebida

```powershell
$segredo = 'o-valor-do-seu-WHATSAPP_WEBHOOK_SECRET'
$corpo = @{
  event = 'messages.upsert'
  instance = 'consultoria-01'
  data = @{
    key = @{ remoteJid = '5511987654321@s.whatsapp.net'; fromMe = $false; id = '3EB0AAA111' }
    pushName = 'Paulo Menezes'
    message = @{ conversation = 'Vi seu conteúdo e queria um orçamento' }
    messageType = 'conversation'
    messageTimestamp = 1786900000
  }
} | ConvertTo-Json -Depth 8

Invoke-WebRequest http://localhost:3000/api/webhooks/whatsapp/evolution -Method Post `
  -Headers @{ 'x-webhook-token' = $segredo } -ContentType 'application/json' -Body $corpo
```

Abra **Conversas**: a mensagem aparece em segundos.

---

## 3. O que verificar

| # | Verificação | Como | Esperado |
|---|---|---|---|
| 1 | Webhook exige o segredo | repetir a chamada **sem** o header | `401` e **nada** gravado |
| 2 | Reenvio não duplica | repetir a chamada idêntica **com** o header | a conversa continua com o mesmo número de mensagens |
| 3 | Grupo é descartado | trocar o `remoteJid` por `...@g.us` | nenhuma conversa criada |
| 4 | Mesma conversa | enviar outra mensagem do mesmo número | entra na conversa existente, não cria outra |
| 5 | Mídia sem legenda | `message = @{ audioMessage = @{ url = '...' } }` | mensagem do tipo `audio` no histórico |
| 6 | Leitura protegida | `GET /api/conversas` sem credencial | `401` |
| 7 | Sugestão de vínculo | enviar de um número já cadastrado em um cliente | `cliente_sugerido` preenchido, `cliente_id` ainda nulo |
| 8 | Handoff | **Virar lead** na tela | cliente com `origem = whatsapp`, histórico importado, conversa `vinculada` |
| 9 | Datas preservadas | ver o histórico do cliente criado | a data de cada interação é a da mensagem, não a de hoje |
| 10 | Handoff repetido | repetir o handoff da mesma conversa | `409` |
| 11 | Arquivar e retomar | arquivar, depois enviar mensagem nova daquele número | volta para a fila sozinha |
| 12 | LGPD — export | `GET /api/clientes/{id}/export` | inclui `conversas` com as `mensagens` |
| 13 | LGPD — exclusão | excluir o cliente | a conversa vinculada some junto (`404` ao consultá-la) |
| 14 | Segredo não vaza | `GET /api/canal/whatsapp` | mostra `segredoWebhookPresente: true`, nunca o valor |

---

## 4. Verificar pelo MCP (paridade)

Crie uma chave em **Integrações** e use-a como Bearer:

```bash
# a fila que o agente enxerga é a mesma da tela
curl -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer SUA_CHAVE" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"listar_conversas","arguments":{"estado":"aberta"}}}'
```

| # | Verificação | Esperado |
|---|---|---|
| 1 | `tools/list` | as 4 ferramentas de conversa aparecem (15 no total) |
| 2 | `listar_conversas` | mesma fila da interface |
| 3 | `criar_lead_de_conversa` | cliente criado com **`created_by = 'ia'`** |
| 4 | `metricas` | o lead criado pelo agente aparece na proporção humano × IA |
| 5 | sem credencial | `401`, sem devolver dado algum |

---

## 5. Conectar a um provedor de verdade

1. Preencher `WHATSAPP_BASE_URL`, `WHATSAPP_INSTANCIA` e `WHATSAPP_TOKEN` no `.env`.
2. Reiniciar o app e abrir **Canal WhatsApp** → **Testar conexão** (deve dizer "Instância
   conectada ao WhatsApp").
3. No painel do provedor, cadastrar o webhook para o evento `messages.upsert` apontando para o
   endereço que a tela mostra, com o header `x-webhook-token` igual ao segredo do `.env`.
4. Mandar uma mensagem real para o número e conferir a tela **Conversas**.

> Em produção o webhook precisa ser alcançável pela internet — em desenvolvimento local, use
> um túnel (ngrok, cloudflared) ou continue com os eventos simulados acima.
