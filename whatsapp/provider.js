// whatsapp/provider.js — contrato único de provedor de WhatsApp (contrato em
// specs/002-whatsapp-canal-entrada/contracts/whatsapp-provider.md).
//
// Nenhum código de negócio conhece o nome do fornecedor. Cada provedor é um adaptador
// que implementa este contrato, e o payload cru dele é convertido para a MensagemNormalizada
// AQUI NA BORDA — o conversas-service nunca vê JSON de fornecedor.
//
// Um adaptador exporta:
//   id                      identificador curto ('evolution', 'zapi')
//   normalizarWebhook(body) → MensagemNormalizada[]   (lista vazia = nada a fazer)
//   statusConexao(config)   → { conectado: boolean, detalhe: string }
//
// MensagemNormalizada — o único formato que circula dentro do CRM:
//   { provedor, instancia, externo_id, direcao, telefone, nome_perfil,
//     tipo, texto, midia_url, timestamp }
const crypto = require('crypto');

const ADAPTADORES = {
  evolution: require('./evolution'),
  // zapi: require('./zapi'),   ← entra aqui, sem tocar em mais nada (SC-006)
};

// Configuração do canal. Segredos vivem apenas no ambiente (constituição: "segredos
// vivem apenas em .env"); nada disso é aceito ou devolvido pela interface.
function config() {
  return {
    provedor: (process.env.WHATSAPP_PROVEDOR || 'evolution').trim().toLowerCase(),
    baseUrl: (process.env.WHATSAPP_BASE_URL || '').trim().replace(/\/+$/, ''),
    instancia: (process.env.WHATSAPP_INSTANCIA || '').trim(),
    token: process.env.WHATSAPP_TOKEN || '',
    webhookSecret: process.env.WHATSAPP_WEBHOOK_SECRET || '',
    numero: (process.env.WHATSAPP_NUMERO || '').trim(),
  };
}

function obterAdaptador(id) {
  return ADAPTADORES[(id || '').trim().toLowerCase()] || null;
}

// Comparação em tempo constante entre valores de tamanhos diferentes.
// timingSafeEqual exige buffers do mesmo tamanho e lança se diferirem — o que, por si,
// já vazaria o tamanho do segredo. Resumir os dois lados primeiro iguala o tamanho
// sem revelar nada sobre o conteúdo.
function comparaSegredo(a, b) {
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Autenticação do webhook. A Evolution API NÃO assina as chamadas (ver research.md, R2):
// não há HMAC para conferir. O que dá para exigir é a posse de um segredo compartilhado,
// aceito por header (preferido — não aparece em log de acesso) ou no caminho da URL,
// para o caso de o provedor instalado não permitir headers customizados.
function webhookAutenticado(req) {
  const { webhookSecret } = config();
  // Sem segredo configurado o canal fica FECHADO. Recusar é a falha segura:
  // um webhook público sem verificação aceita conversa falsa de qualquer um.
  if (!webhookSecret) return false;

  const doHeader = req.get('x-webhook-token')
    || (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const doCaminho = req.params && req.params.segredo;

  return comparaSegredo(doHeader, webhookSecret) || comparaSegredo(doCaminho, webhookSecret);
}

// O que a interface pode ver: tudo menos os segredos (FR-015).
function configPublica(baseUrlDoApp) {
  const c = config();
  const adaptador = obterAdaptador(c.provedor);
  return {
    provedor: c.provedor,
    provedorSuportado: Boolean(adaptador),
    baseUrl: c.baseUrl || null,
    instancia: c.instancia || null,
    numero: c.numero || null,
    credencialPresente: Boolean(c.token),
    segredoWebhookPresente: Boolean(c.webhookSecret),
    // endereço que o dono precisa cadastrar no painel do provedor
    webhookUrl: `${(baseUrlDoApp || '').replace(/\/+$/, '')}/api/webhooks/whatsapp/${c.provedor}`,
  };
}

async function testarConexao() {
  const c = config();
  const adaptador = obterAdaptador(c.provedor);
  if (!adaptador) {
    return { conectado: false, detalhe: `Provedor "${c.provedor}" não é suportado por esta versão.` };
  }
  if (!c.baseUrl || !c.token || !c.instancia) {
    return {
      conectado: false,
      detalhe: 'Configuração incompleta: defina WHATSAPP_BASE_URL, WHATSAPP_INSTANCIA e WHATSAPP_TOKEN no arquivo .env.',
    };
  }
  return adaptador.statusConexao(c);
}

module.exports = { config, configPublica, obterAdaptador, webhookAutenticado, testarConexao };
