// whatsapp/evolution.js — adaptador da Evolution API v2.
//
// Traduz o payload do fornecedor para a MensagemNormalizada do CRM. Tudo que é
// "jeito da Evolution" (formato do JID, onde mora o texto, epoch em segundos)
// morre aqui dentro — fora desta pasta ninguém sabe que a Evolution existe.
//
// Formato do evento conferido na documentação do fornecedor (research.md, R1):
//   { event, instance, data: { key: { remoteJid, fromMe, id }, pushName,
//                              message: {...}, messageType, messageTimestamp } }

const ID = 'evolution';

// Sufixo do remoteJid diz o tipo do destino. Só atendimento 1:1 interessa (FR-006):
// @g.us é grupo e @broadcast é lista de transmissão/status.
const JID_PESSOA = ['@s.whatsapp.net', '@lid'];

function ehConversaDePessoa(remoteJid) {
  const jid = String(remoteJid || '').toLowerCase();
  return JID_PESSOA.some((sufixo) => jid.endsWith(sufixo));
}

// "5511999999999@s.whatsapp.net" → "5511999999999"
function telefoneDoJid(remoteJid) {
  return String(remoteJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

// A Evolution manda epoch em SEGUNDOS, às vezes como string.
// O banco guarda texto local no formato 'YYYY-MM-DD HH:MM:SS' (mesmo de datetime('now','localtime')).
function paraDataLocal(messageTimestamp) {
  const segundos = Number(messageTimestamp);
  const d = Number.isFinite(segundos) && segundos > 0 ? new Date(segundos * 1000) : new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `
    + `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// O texto NÃO fica sempre no mesmo lugar: mensagem simples usa `conversation`,
// mensagem com formatação/resposta usa `extendedTextMessage.text`, e mídia usa a
// legenda do próprio objeto. Cobrir só o caso comum perderia conteúdo silenciosamente.
function extrairConteudo(message = {}) {
  if (typeof message.conversation === 'string') {
    return { tipo: 'texto', texto: message.conversation, midia_url: null };
  }
  if (message.extendedTextMessage) {
    return { tipo: 'texto', texto: message.extendedTextMessage.text || null, midia_url: null };
  }
  if (message.imageMessage) {
    return { tipo: 'imagem', texto: message.imageMessage.caption || null, midia_url: message.imageMessage.url || null };
  }
  if (message.audioMessage) {
    return { tipo: 'audio', texto: null, midia_url: message.audioMessage.url || null };
  }
  if (message.videoMessage) {
    return { tipo: 'outro', texto: message.videoMessage.caption || null, midia_url: message.videoMessage.url || null };
  }
  if (message.documentMessage) {
    return {
      tipo: 'documento',
      texto: message.documentMessage.caption || message.documentMessage.fileName || null,
      midia_url: message.documentMessage.url || null,
    };
  }
  if (message.contactMessage || message.contactsArrayMessage) {
    const c = message.contactMessage || {};
    return { tipo: 'contato', texto: c.displayName || null, midia_url: null };
  }
  // Tipo que ainda não tratamos (enquete, localização, figurinha...): registra a
  // ocorrência em vez de descartar — buraco no histórico é pior que rótulo genérico.
  return { tipo: 'outro', texto: null, midia_url: null };
}

// Devolve SEMPRE uma lista: a Evolution manda um evento por mensagem, mas algumas
// configurações agrupam várias em `data`. Lista cobre os dois casos sem perder mensagem.
function normalizarWebhook(body) {
  if (!body || typeof body !== 'object') return [];

  // aceita 'messages.upsert' e 'MESSAGES_UPSERT' — o fornecedor usa as duas grafias
  const evento = String(body.event || '').toLowerCase().replace(/_/g, '.');
  if (evento !== 'messages.upsert') return [];

  const instancia = String(body.instance || '');
  const itens = Array.isArray(body.data) ? body.data : [body.data];

  return itens.map((item) => {
    if (!item || !item.key) return null;

    const remoteJid = item.key.remoteJid;
    if (!ehConversaDePessoa(remoteJid)) return null;      // grupo/broadcast: descarta

    const telefone = telefoneDoJid(remoteJid);
    if (!telefone) return null;

    const { tipo, texto, midia_url } = extrairConteudo(item.message);

    return {
      provedor: ID,
      instancia,
      externo_id: item.key.id || null,
      direcao: item.key.fromMe ? 'saida' : 'entrada',
      telefone,
      nome_perfil: item.pushName || null,
      tipo,
      texto,
      midia_url,
      timestamp: paraDataLocal(item.messageTimestamp),
    };
  }).filter(Boolean);
}

// Estado da instância no fornecedor: GET /instance/connectionState/{instancia},
// autenticado pelo header `apikey` (é assim que a Evolution autentica — não é Bearer).
async function statusConexao({ baseUrl, instancia, token }) {
  try {
    const resp = await fetch(`${baseUrl}/instance/connectionState/${encodeURIComponent(instancia)}`, {
      method: 'GET',
      headers: { apikey: token, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
    });

    if (resp.status === 401 || resp.status === 403) {
      return { conectado: false, detalhe: 'Credencial recusada pelo provedor. Confira WHATSAPP_TOKEN.' };
    }
    if (resp.status === 404) {
      return { conectado: false, detalhe: `Instância "${instancia}" não existe nesse servidor.` };
    }
    if (!resp.ok) {
      return { conectado: false, detalhe: `O provedor respondeu ${resp.status}.` };
    }

    const corpo = await resp.json().catch(() => ({}));
    const estado = (corpo.instance && corpo.instance.state) || corpo.state || 'desconhecido';
    if (estado === 'open') return { conectado: true, detalhe: 'Instância conectada ao WhatsApp.' };
    if (estado === 'connecting') {
      return { conectado: false, detalhe: 'Instância conectando — leia o QR Code no painel do provedor.' };
    }
    return { conectado: false, detalhe: `Instância desconectada (estado: ${estado}).` };
  } catch (e) {
    const motivo = e.name === 'TimeoutError' ? 'o provedor não respondeu a tempo' : e.message;
    return { conectado: false, detalhe: `Não foi possível falar com o provedor: ${motivo}.` };
  }
}

module.exports = { id: ID, normalizarWebhook, statusConexao };
