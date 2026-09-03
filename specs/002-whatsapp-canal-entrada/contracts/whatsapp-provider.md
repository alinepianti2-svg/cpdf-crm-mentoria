# Contrato — adaptador de provedor de WhatsApp

**Feature**: `002-whatsapp-canal-entrada`

A fronteira que torna o fornecedor substituível. Tudo que é "jeito de um fornecedor" vive
dentro de `whatsapp/`; fora dessa pasta, ninguém sabe que a Evolution existe.

**Critério de aceite ligado a este contrato (SC-006):** trocar de provedor não deve alterar
nenhum arquivo fora de `whatsapp/`.

---

## O que um adaptador exporta

```js
module.exports = { id, normalizarWebhook, statusConexao };
```

| Membro | Assinatura | Responsabilidade |
|---|---|---|
| `id` | `string` | Identificador curto (`'evolution'`, `'zapi'`). Aparece na URL do webhook e na coluna `conversas.provedor` |
| `normalizarWebhook` | `(body) => MensagemNormalizada[]` | Converte o payload cru do fornecedor. Lista vazia = nada a fazer (evento de outro tipo, grupo, broadcast). **Nunca lança** por payload estranho |
| `statusConexao` | `(config) => Promise<{ conectado, detalhe }>` | Consulta o fornecedor e responde em linguagem de gente. `detalhe` é lido por uma pessoa na tela |

Quando a fase F3 (canal de saída) chegar, o contrato ganha `enviarTexto`, `enviarMidia` e
`enviarTemplate` — por isso o formato normalizado já carrega `direcao`.

---

## MensagemNormalizada

O **único** formato que circula dentro do CRM:

```js
{
  provedor:   'evolution',
  instancia:  'consultoria-01',
  externo_id: '3EB0XXXX',          // id do fornecedor — sustenta a idempotência
  direcao:    'entrada',           // entrada | saida
  telefone:   '5511987654321',     // só dígitos, com código do país
  nome_perfil:'Paulo Menezes',     // pode ser null
  tipo:       'texto',             // texto | imagem | audio | documento | contato | outro
  texto:      'Vi seu conteúdo…',  // null quando não há texto nem legenda
  midia_url:  null,                // referência no fornecedor; o CRM não baixa arquivo
  timestamp:  '2026-05-30 09:15:00', // hora local, no formato do banco
}
```

**Regras que o adaptador precisa cumprir:**

1. **Converter o tempo.** Fornecedores mandam epoch (segundos, às vezes como string). O CRM
   guarda texto local `YYYY-MM-DD HH:MM:SS`.
2. **Achar o texto onde quer que ele esteja.** Um mesmo fornecedor coloca o conteúdo em campos
   diferentes conforme o tipo. Cobrir só o caso comum perde mensagem em silêncio.
3. **Nunca inventar tipo.** Formato desconhecido vira `tipo: 'outro'` — registro genérico é
   melhor que buraco no histórico.
4. **Filtrar o que não é atendimento 1:1.** Grupo e lista de transmissão saem da lista.
5. **Só dígitos no telefone.** A comparação com clientes cadastrados depende disso.

---

## Autenticação do webhook

Fica em `whatsapp/provider.js` (comum a todos os adaptadores), porque é política do CRM, não
detalhe de fornecedor:

- Segredo compartilhado em `WHATSAPP_WEBHOOK_SECRET`, aceito no header `x-webhook-token`
  (preferido) ou no último segmento do caminho.
- Comparação com `crypto.timingSafeEqual` sobre o resumo SHA-256 dos dois lados — iguala o
  tamanho sem revelar nada.
- **Sem segredo configurado, o canal fica fechado.** Falha segura, não falha aberta.

Se algum fornecedor futuro oferecer **assinatura HMAC** do corpo, o adaptador dele deve expor
`validarAssinatura(req)` e o `provider.js` deve preferi-la ao segredo compartilhado: HMAC prova
integridade do conteúdo, o segredo prova apenas quem chamou (ver research.md, R2).

---

## Como acrescentar um provedor

1. Criar `whatsapp/{novo}.js` implementando o contrato acima.
2. Registrar em `ADAPTADORES` no `whatsapp/provider.js`.
3. Ajustar `WHATSAPP_PROVEDOR` no `.env` e cadastrar o webhook no painel do novo fornecedor.

Nada além disso. Se algum passo pedir mudança em `conversas-service.js`, `server.js` ou no
frontend, o contrato foi furado — e o SC-006 falhou.
