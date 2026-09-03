# Phase 0 — Research: Canal de Entrada WhatsApp

**Feature**: `002-whatsapp-canal-entrada` | **Date**: 2026-08-16

Registro das decisões que dependiam de informação externa. Nada aqui foi presumido: o formato do
provedor foi conferido na documentação, e o que a documentação **não** garante está marcado como
tal — com a mitigação correspondente.

---

## R1. Formato do evento de mensagem recebida (Evolution API v2)

**Pergunta**: qual é a forma exata do payload que o provedor entrega ao webhook?

**Achado**: o evento `messages.upsert` chega com envelope + dados da mensagem:

```json
{
  "event": "messages.upsert",
  "instance": "consultoria-01",
  "data": {
    "key": { "remoteJid": "5511999999999@s.whatsapp.net", "fromMe": false, "id": "3EB0XXXX" },
    "pushName": "Maria Souza",
    "message": { "conversation": "Oi, vi sua palestra e queria um orçamento" },
    "messageType": "conversation",
    "messageTimestamp": "1234567890"
  },
  "sender": "5511888888888@s.whatsapp.net",
  "server_url": "https://...",
  "apikey": "<token da instância>"
}
```

**Consequências para o desenho**:

- O texto **não** está sempre no mesmo lugar: mensagem simples usa `message.conversation`;
  mensagem com formatação/resposta usa `message.extendedTextMessage.text`. Mídia usa
  `imageMessage`, `audioMessage`, `documentMessage`, cada uma com sua estrutura e legenda própria.
  A normalização precisa cobrir esses caminhos, e não apenas o mais comum.
- `messageTimestamp` vem em **segundos** (epoch Unix), às vezes como string — precisa de conversão
  explícita para o formato de data usado pelo banco.
- `key.fromMe` distingue mensagem recebida de mensagem enviada pelo próprio número. O webhook
  dispara para as duas.
- `key.id` é o identificador do provedor — é ele que sustenta a idempotência exigida pelo FR-003.

**Fontes**: [Evolution API — Webhooks](https://evolutionapi-evolution-api-90.mintlify.app/concepts/webhooks) ·
[Manual de Integração Evolution API V2](https://gist.github.com/dantetesta/b8b7e7e2d6196beae968c8b0a61afb7a)

---

## R2. Validação do webhook — o provedor NÃO assina as chamadas

**Pergunta**: como cumprir o FR-001 ("recusar chamada sem assinatura válida")?

**Achado**: a Evolution API **não emite assinatura HMAC** dos webhooks. A documentação oferece
apenas: `apikey` dentro do próprio corpo, headers customizados configuráveis (Bearer) e, em
algumas versões, JWT. Não existe o mecanismo clássico "assine o corpo com um segredo compartilhado
e envie o resumo no header", como fazem Stripe ou GitHub.

**Por que isso importa**: o endereço de webhook é uma porta aberta na internet. Sem verificação,
qualquer pessoa que descubra a URL injeta conversas falsas na base — e, como a fila de conversas
alimenta a criação de leads, o estrago passa do incômodo ao operacional.

**Decisão**: validar por **segredo compartilhado comparado em tempo constante**, com duas camadas:

1. **Header** `x-webhook-token`, configurado no provedor como header customizado. É o caminho
   preferido — não aparece em log de acesso nem em histórico de proxy.
2. **Segredo no caminho da URL** (`/api/webhooks/whatsapp/:provedor/:segredo`), aceito como
   alternativa para o caso de o provedor não permitir headers customizados na versão instalada.

Ambos comparados com `crypto.timingSafeEqual`, como já se faz com as chaves de API (Princípio II).
Sem segredo válido → `401`, sem gravar nada.

**Alternativa rejeitada**: confiar no campo `apikey` do corpo. O corpo é inteiramente controlado
por quem chama — validar um dado que o atacante escolhe não é validação. Serve, no máximo, como
conferência adicional depois que o segredo já autenticou a chamada.

**Registrar como limitação**: essa é uma verificação de **autenticação**, não de **integridade** —
ela prova que quem chamou conhece o segredo, mas não prova que o corpo não foi alterado no
caminho. Com TLS ponta a ponta (Traefik, já em uso) o risco residual é aceitável. Se um provedor
futuro oferecer HMAC, o adaptador dele deve usar HMAC, e o contrato já prevê isso.

---

## R3. Como distinguir conversa de grupo

**Pergunta**: como cumprir o FR-006 (descartar mensagens de grupo)?

**Achado**: o `remoteJid` carrega o tipo do destino no sufixo — contato individual termina em
`@s.whatsapp.net`, grupo termina em `@g.us`. Também aparecem `@lid` (identificador anônimo mais
recente) e `@broadcast` (listas de transmissão e status).

**Decisão**: aceitar apenas `@s.whatsapp.net` e `@lid`; descartar `@g.us` e `@broadcast`, sem criar
conversa. A regra vive no adaptador (normalização), não na lógica de negócio.

---

## R4. Identidade do contato — o mesmo número em formatos diferentes

**Pergunta**: como evitar que o mesmo contato vire duas conversas, ou que o reconhecimento de
cliente existente (FR-011) falhe?

**Contexto**: o provedor entrega o número no formato internacional sem símbolos
(`5511999999999`), enquanto o CRM guarda telefone digitado por pessoa — `(11) 98877-1020`. Além
disso, celulares brasileiros ganharam um nono dígito que nem sempre aparece nos registros antigos,
e o WhatsApp frequentemente omite esse dígito no identificador de números de São Paulo.

**Decisão**: guardar na conversa o número **como o provedor entrega** (fonte da verdade do canal) e
comparar com os clientes por uma forma canônica: apenas dígitos, sem código de país, considerando
os **8 últimos dígitos** como chave de comparação. Oito dígitos é o maior sufixo estável entre
"com nono dígito" e "sem nono dígito" — compara sem falso negativo.

**Risco assumido**: comparar por sufixo pode, em tese, aproximar dois números diferentes de DDDs
distintos. Por isso o resultado é **sugestão de vínculo com confirmação humana** (FR-011), nunca
vínculo automático. A ambiguidade fica visível para quem decide, em vez de virar erro silencioso.

---

## R5. Onde guardar a credencial do provedor

**Pergunta**: o token da instância vai para o banco (cifrado) ou para o ambiente?

**Contexto**: o token precisa ser **usado** para chamar o provedor (teste de conexão agora, envio
na F3), então guardar só o hash — como se faz com as chaves de API — não serve: hash não volta.
Restariam cifrar no banco ou manter no ambiente.

**Decisão**: **manter no `.env`**. A constituição do projeto é explícita: "segredos vivem apenas em
`.env` (nunca versionado)". Cifrar no banco exigiria uma chave mestra que, ela própria, teria de
morar no `.env` — mesma dependência, mais código, mais superfície de erro, sem ganho real para um
sistema de instalação única.

**Efeito na especificação**: o FR-014 previa a credencial digitada na interface. Passa a ser: a
interface administra o que **não** é segredo (provedor, endereço, instância, número) e mostra o
**estado** da credencial (presente/ausente) e o endereço de webhook a configurar no provedor — sem
nunca exibir nem receber o segredo. A spec foi ajustada para refletir isso.

**Variáveis novas**: `WHATSAPP_PROVEDOR`, `WHATSAPP_BASE_URL`, `WHATSAPP_INSTANCIA`,
`WHATSAPP_TOKEN`, `WHATSAPP_WEBHOOK_SECRET`. Registradas na Complexity Tracking do plano, porque a
constituição enumera as variáveis reconhecidas.

---

## R6. Processamento assíncrono sem introduzir infraestrutura

**Pergunta**: como responder ao provedor imediatamente (FR-002) sem fila nem serviço novo?

**Decisão**: responder `200` e processar no próximo tique do event loop (`setImmediate`), gravando
em SQLite síncrono (`better-sqlite3`). Para o volume desta ferramenta — dezenas de conversas por
dia — uma fila externa (Redis, BullMQ) seria infraestrutura sem problema correspondente, o que o
Princípio I proíbe.

**Gatilho de revisão**: se o recebimento passar a perder eventos sob pico, ou se a gravação
começar a competir com as requisições da interface, aí sim existe o problema concreto que
justificaria uma fila — e vira decisão registrada, não improviso.
