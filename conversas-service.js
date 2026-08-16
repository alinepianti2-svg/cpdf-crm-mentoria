// conversas-service.js — regras do canal de entrada (conversas de WhatsApp e handoff).
// Camada de serviço compartilhada pelas rotas REST e pelas ferramentas MCP, do mesmo jeito
// que crm-service.js faz para clientes: os dois caminhos precisam se comportar igual.
//
// O webhook NÃO decide nada — ele valida a credencial, normaliza no adaptador e delega
// para cá. Regra de negócio escondida em webhook é exatamente o que o roadmap proíbe.
//
// Princípio que rege este arquivo: NADA cria lead sozinho. O reconhecimento de cliente
// existente produz SUGESTÃO; criar e vincular exigem um ato confirmado — de uma pessoa
// na interface ou de um agente autenticado via MCP.
const db = require('./db');
const crm = require('./crm-service');

const { ErroDominio } = crm;

const ESTADOS = ['aberta', 'vinculada', 'arquivada'];

// Chave de comparação de telefone: só dígitos, os 8 últimos.
// Oito é o maior sufixo estável entre "com nono dígito" e "sem nono dígito" — o provedor
// entrega 5511999999999 e o cadastro pode ter (11) 98877-1020 ou 8877-1020. Comparar por
// sufixo pode, em tese, aproximar números de DDDs diferentes; por isso o resultado é
// SUGESTÃO com confirmação humana, nunca vínculo automático (ver research.md, R4).
function chaveTelefone(telefone) {
  const digitos = String(telefone || '').replace(/\D/g, '');
  return digitos.slice(-8);
}

// ---------------------------------------------------------------- recebimento

// Grava uma mensagem normalizada pelo adaptador. Idempotente por (conversa, externo_id):
// provedores reenviam o mesmo evento, e o histórico não pode duplicar (FR-003).
// Devolve { conversa, mensagem, duplicada } para o chamador poder registrar o que houve.
function registrarRecebida(msg) {
  if (!msg || !msg.telefone) throw new ErroDominio('Mensagem sem telefone de origem', 400);

  const provedor = msg.provedor || 'desconhecido';
  const instancia = msg.instancia || '';
  const quando = msg.timestamp || null;

  const gravar = db.transaction(() => {
    let conversa = db.prepare(
      'SELECT * FROM conversas WHERE provedor = ? AND instancia = ? AND telefone = ?'
    ).get(provedor, instancia, msg.telefone);

    if (!conversa) {
      const info = db.prepare(`
        INSERT INTO conversas (provedor, instancia, telefone, telefone_chave, nome_perfil, ultima_mensagem_em)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(provedor, instancia, msg.telefone, chaveTelefone(msg.telefone), msg.nome_perfil || null, quando);
      conversa = db.prepare('SELECT * FROM conversas WHERE id = ?').get(info.lastInsertRowid);
    }

    // Evento repetido: sai sem gravar nada e sem mexer na conversa.
    if (msg.externo_id) {
      const jaExiste = db.prepare(
        'SELECT id FROM mensagens WHERE conversa_id = ? AND externo_id = ?'
      ).get(conversa.id, msg.externo_id);
      if (jaExiste) {
        return { conversa, mensagem: db.prepare('SELECT * FROM mensagens WHERE id = ?').get(jaExiste.id), duplicada: true };
      }
    }

    const info = db.prepare(`
      INSERT INTO mensagens (conversa_id, externo_id, direcao, tipo, texto, midia_url, status, enviada_por, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      conversa.id,
      msg.externo_id || null,
      msg.direcao === 'saida' ? 'saida' : 'entrada',
      msg.tipo || 'outro',
      msg.texto || null,
      msg.midia_url || null,
      msg.direcao === 'saida' ? 'enviada' : 'recebida',
      // quem escreveu: mensagem que chega é do contato; mensagem que sai daqui foi a
      // pessoa respondendo pelo próprio celular (envio pelo CRM é F3)
      msg.direcao === 'saida' ? 'humano' : 'contato',
      quando || new Date().toISOString().slice(0, 19).replace('T', ' ')
    );

    // Conversa arquivada que recebe mensagem nova volta para a fila: o assunto foi
    // retomado, e deixá-la escondida faria o CRM perder um lead que voltou (FR-013).
    const novoEstado = conversa.estado === 'arquivada'
      ? (conversa.cliente_id ? 'vinculada' : 'aberta')
      : conversa.estado;

    db.prepare(`
      UPDATE conversas
      SET ultima_mensagem_em = ?, estado = ?, nome_perfil = COALESCE(nome_perfil, ?)
      WHERE id = ?
    `).run(quando, novoEstado, msg.nome_perfil || null, conversa.id);

    return {
      conversa: db.prepare('SELECT * FROM conversas WHERE id = ?').get(conversa.id),
      mensagem: db.prepare('SELECT * FROM mensagens WHERE id = ?').get(info.lastInsertRowid),
      duplicada: false,
    };
  });

  return gravar();
}

// ---------------------------------------------------------------- leitura

// Fila de conversas. Para as que ainda não têm cliente, sugere um candidato pelo
// telefone — sugestão apenas: quem vincula é uma pessoa (FR-011).
function listarConversas({ estado } = {}) {
  if (estado && !ESTADOS.includes(estado)) throw new ErroDominio('Estado invalido', 400);

  const conversas = db.prepare(`
    SELECT c.*,
           cl.nome AS cliente_nome,
           (SELECT COUNT(*) FROM mensagens m WHERE m.conversa_id = c.id) AS total_mensagens,
           (SELECT m.texto FROM mensagens m WHERE m.conversa_id = c.id
             ORDER BY m.timestamp DESC, m.id DESC LIMIT 1) AS ultima_mensagem_texto,
           (SELECT m.tipo FROM mensagens m WHERE m.conversa_id = c.id
             ORDER BY m.timestamp DESC, m.id DESC LIMIT 1) AS ultima_mensagem_tipo
    FROM conversas c
    LEFT JOIN clientes cl ON cl.id = c.cliente_id
    ${estado ? 'WHERE c.estado = ?' : ''}
    ORDER BY c.ultima_mensagem_em DESC, c.id DESC
  `).all(...(estado ? [estado] : []));

  const buscarCandidato = db.prepare(`
    SELECT id, nome, empresa, telefone FROM clientes
    WHERE telefone IS NOT NULL AND telefone != ''
      AND replace(replace(replace(replace(replace(telefone,'(',''),')',''),'-',''),' ',''),'+','') LIKE ?
    LIMIT 1
  `);

  return conversas.map((c) => {
    if (c.cliente_id || !c.telefone_chave) return { ...c, cliente_sugerido: null };
    const candidato = buscarCandidato.get(`%${c.telefone_chave}`);
    return { ...c, cliente_sugerido: candidato || null };
  });
}

function obterConversa(id) {
  const conversa = db.prepare(`
    SELECT c.*, cl.nome AS cliente_nome
    FROM conversas c LEFT JOIN clientes cl ON cl.id = c.cliente_id
    WHERE c.id = ?
  `).get(id);
  if (!conversa) throw new ErroDominio('Conversa nao encontrada', 404);
  conversa.mensagens = listarMensagens(id);
  return conversa;
}

function listarMensagens(id) {
  const existe = db.prepare('SELECT id FROM conversas WHERE id = ?').get(id);
  if (!existe) throw new ErroDominio('Conversa nao encontrada', 404);
  return db.prepare(
    'SELECT * FROM mensagens WHERE conversa_id = ? ORDER BY timestamp ASC, id ASC'
  ).all(id);
}

// ---------------------------------------------------------------- handoff

// Uma mensagem vira uma linha de histórico do cliente. Mídia sem legenda também vira
// linha: buraco silencioso no histórico é pior que uma linha descritiva.
const ROTULO_TIPO = {
  imagem: '(imagem recebida)',
  audio: '(áudio recebido)',
  documento: '(documento recebido)',
  contato: '(contato compartilhado)',
  outro: '(mensagem recebida)',
};

function textoDaInteracao(m) {
  const corpo = (m.texto && m.texto.trim()) || ROTULO_TIPO[m.tipo] || ROTULO_TIPO.outro;
  const quem = m.direcao === 'saida' ? 'eu' : 'contato';
  return `[WhatsApp · ${quem}] ${corpo}`.slice(0, 5000);
}

// Copia o histórico da conversa para as interações do cliente, preservando QUANDO
// aconteceu: importar conversa de três semanas atrás não pode parecer que foi hoje.
// gerado_por_ia = 0 sempre — quem escreveu foi uma pessoa real do outro lado; a autoria
// de quem fez a importação fica em clientes.created_by.
function copiarHistorico(conversaId, clienteId) {
  const mensagens = db.prepare(
    'SELECT * FROM mensagens WHERE conversa_id = ? ORDER BY timestamp ASC, id ASC'
  ).all(conversaId);

  const inserir = db.prepare(
    'INSERT INTO interacoes (cliente_id, texto, gerado_por_ia, data) VALUES (?, ?, 0, ?)'
  );
  for (const m of mensagens) inserir.run(clienteId, textoDaInteracao(m), m.timestamp);
  return mensagens.length;
}

function vincular(conversaId, clienteId, { copiar = true } = {}) {
  const conversa = db.prepare('SELECT * FROM conversas WHERE id = ?').get(conversaId);
  if (!conversa) throw new ErroDominio('Conversa nao encontrada', 404);
  if (conversa.cliente_id) throw new ErroDominio('Conversa ja esta vinculada a um cliente', 409);

  const cliente = db.prepare('SELECT id FROM clientes WHERE id = ?').get(clienteId);
  if (!cliente) throw new ErroDominio('Cliente nao encontrado', 404);

  const aplicar = db.transaction(() => {
    const importadas = copiar ? copiarHistorico(conversaId, clienteId) : 0;
    db.prepare("UPDATE conversas SET cliente_id = ?, estado = 'vinculada' WHERE id = ?")
      .run(clienteId, conversaId);
    return importadas;
  });

  const importadas = aplicar();
  return { conversa: obterConversa(conversaId), interacoes_importadas: importadas };
}

// Handoff: a conversa vira um cliente novo. `dados` é o que a pessoa confirmou na ficha —
// passa pela mesma whitelist de crm.criarCliente, e a autoria vem da credencial (`autor`).
function criarLead(conversaId, dados = {}, autor) {
  const conversa = db.prepare('SELECT * FROM conversas WHERE id = ?').get(conversaId);
  if (!conversa) throw new ErroDominio('Conversa nao encontrada', 404);
  if (conversa.cliente_id) throw new ErroDominio('Conversa ja esta vinculada a um cliente', 409);

  const nome = (dados.nome || conversa.nome_perfil || '').trim();
  if (!nome) {
    throw new ErroDominio('Informe o nome do contato: esta conversa nao tem nome de perfil', 400);
  }

  const executar = db.transaction(() => {
    const cliente = crm.criarCliente({
      ...dados,
      nome,
      telefone: dados.telefone || conversa.telefone,
      origem: dados.origem || 'whatsapp',
    }, autor);

    const importadas = copiarHistorico(conversaId, cliente.id);
    db.prepare("UPDATE conversas SET cliente_id = ?, estado = 'vinculada' WHERE id = ?")
      .run(cliente.id, conversaId);

    return { cliente, importadas };
  });

  const { cliente, importadas } = executar();
  return { cliente, conversa: obterConversa(conversaId), interacoes_importadas: importadas };
}

function arquivar(conversaId) {
  const conversa = db.prepare('SELECT id FROM conversas WHERE id = ?').get(conversaId);
  if (!conversa) throw new ErroDominio('Conversa nao encontrada', 404);
  db.prepare("UPDATE conversas SET estado = 'arquivada' WHERE id = ?").run(conversaId);
  return obterConversa(conversaId);
}

function desarquivar(conversaId) {
  const conversa = db.prepare('SELECT * FROM conversas WHERE id = ?').get(conversaId);
  if (!conversa) throw new ErroDominio('Conversa nao encontrada', 404);
  const estado = conversa.cliente_id ? 'vinculada' : 'aberta';
  db.prepare('UPDATE conversas SET estado = ? WHERE id = ?').run(estado, conversaId);
  return obterConversa(conversaId);
}

// ---------------------------------------------------------------- LGPD

// Usado pelo export do cliente: conversa é dado pessoal do titular e precisa sair junto.
function conversasDoCliente(clienteId) {
  const conversas = db.prepare('SELECT * FROM conversas WHERE cliente_id = ?').all(clienteId);
  return conversas.map((c) => ({
    ...c,
    mensagens: db.prepare(
      'SELECT * FROM mensagens WHERE conversa_id = ? ORDER BY timestamp ASC, id ASC'
    ).all(c.id),
  }));
}

// Usado pela exclusão do cliente. Explícito, e não por cascata do banco: cliente_id é
// SET NULL de propósito, então é o serviço que decide o que apagar no pedido do titular.
function excluirConversasDoCliente(clienteId) {
  const ids = db.prepare('SELECT id FROM conversas WHERE cliente_id = ?').all(clienteId).map((c) => c.id);
  if (!ids.length) return 0;
  const marcadores = ids.map(() => '?').join(',');
  db.prepare(`DELETE FROM mensagens WHERE conversa_id IN (${marcadores})`).run(...ids);
  db.prepare(`DELETE FROM conversas WHERE id IN (${marcadores})`).run(...ids);
  return ids.length;
}

// Direitos do titular com o canal incluído (FR-023). Ficam aqui, e não na rota, porque
// são regra de negócio; e aqui, e não em crm-service.js, porque este módulo é que conhece
// conversas — o contrário criaria dependência circular entre os dois serviços.
function exportarClienteCompleto(clienteId) {
  const cliente = crm.exportarCliente(clienteId);
  cliente.conversas = conversasDoCliente(clienteId);
  return cliente;
}

function excluirClienteCompleto(clienteId) {
  const apagar = db.transaction(() => {
    const conversasRemovidas = excluirConversasDoCliente(clienteId);
    const resultado = crm.excluirCliente(clienteId);   // valida existência e lança 404
    return { ...resultado, conversas_removidas: conversasRemovidas };
  });
  return apagar();
}

module.exports = {
  ESTADOS, chaveTelefone,
  registrarRecebida,
  listarConversas, obterConversa, listarMensagens,
  criarLead, vincular, arquivar, desarquivar,
  conversasDoCliente, excluirConversasDoCliente,
  exportarClienteCompleto, excluirClienteCompleto,
};
