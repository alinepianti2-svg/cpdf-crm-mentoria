// server.js — API REST + serve o frontend + servidor MCP autenticado (/mcp)
require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const yaml = require('js-yaml');
const db = require('./db');
const auth = require('./auth');
const crm = require('./crm-service'); // lógica de domínio compartilhada por REST e MCP
const conversas = require('./conversas-service'); // canal de entrada (WhatsApp) — mesma camada p/ REST e MCP
const whatsapp = require('./whatsapp/provider'); // contrato único de provedor; nada aqui conhece o fornecedor

// Spec OpenAPI (carregado do openapi.yaml na raiz do projeto) — só para validar
// no boot que o arquivo está íntegro; o Scalar consome o YAML direto de /openapi.yaml.
const openapiSpec = yaml.load(fs.readFileSync(path.join(__dirname, 'openapi.yaml'), 'utf8'));

// Bundle do Scalar servido pelo próprio app (nunca de CDN): a CSP permite apenas
// 'self' em script-src, e afrouxá-la só para a documentação não se justifica.
// O caminho é derivado do entrypoint do pacote porque o campo "exports" dele
// não publica subcaminhos — require.resolve('@scalar/api-reference/...') falharia.
const SCALAR_BUNDLE = path.join(
  path.dirname(require.resolve('@scalar/api-reference')), 'browser', 'standalone.js'
);

const app = express();
const PORT = process.env.PORT || 3000;

// ---- Segurança de transporte / cabeçalhos ----
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      scriptSrc: ["'self'", "'unsafe-inline'"], // app usa handlers inline (onclick)
      // helmet força script-src-attr 'none' por padrão, o que bloqueia os
      // handlers inline (onclick/ondragstart/ondrop) — precisamos liberar:
      scriptSrcAttr: ["'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
    },
  },
  hsts: process.env.NODE_ENV === 'production', // ativar atrás de HTTPS
}));
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());

// =================== WEBHOOK DO CANAL (WhatsApp) ===================
// Registrado ANTES do limite geral de /api de propósito: quem chama aqui é o provedor,
// e uma rajada de mensagens não pode consumir a cota da pessoa que está usando a tela.
// Cota própria, mais generosa, porque o volume normal é de máquina (FR-007).
const webhookLimiter = rateLimit({
  windowMs: 60 * 1000, max: 300, message: { erro: 'Muitas requisições.' },
});

// Este é o único endpoint sem sessão e sem chave de API: o provedor não tem como
// carregar credencial de pessoa nem de agente. A autenticação dele é um segredo
// compartilhado, comparado em tempo constante (research.md, R2). Sem ele → 401,
// sem gravar nada. O segredo pode vir por header (preferido) ou no caminho.
function receberWebhook(req, res) {
  if (!whatsapp.webhookAutenticado(req)) {
    return res.status(401).json({ erro: 'Nao autorizado' });
  }

  const adaptador = whatsapp.obterAdaptador(req.params.provedor);
  if (!adaptador) return res.status(404).json({ erro: 'Provedor desconhecido' });

  // Responde JÁ e processa depois: provedor que espera interpreta demora como falha
  // e reenvia o evento (FR-002). A gravação é idempotente, então reenvio não duplica.
  res.status(200).json({ ok: true });

  setImmediate(() => {
    try {
      const mensagens = adaptador.normalizarWebhook(req.body);
      for (const msg of mensagens) {
        try {
          conversas.registrarRecebida(msg);
        } catch (e) {
          console.error('[webhook] falha ao registrar mensagem:', e.message);
        }
      }
    } catch (e) {
      console.error('[webhook] payload nao reconhecido:', e.message);
    }
  });
}

app.post('/api/webhooks/whatsapp/:provedor', webhookLimiter, receberWebhook);
// variante com o segredo no caminho, para provedores que não permitem header customizado
app.post('/api/webhooks/whatsapp/:provedor/:segredo', webhookLimiter, receberWebhook);

// limite geral + limite específico para login (anti brute force) + limite do MCP
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, max: 600 }));
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: { erro: 'Muitas tentativas. Tente mais tarde.' } });
const mcpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 600, message: { erro: 'Muitas requisições. Tente mais tarde.' } });

// quem é o autor de uma escrita (auditoria confiável, derivada da credencial)
const autorDe = (req) => (req.principal.tipo === 'humano' ? 'humano' : 'ia');

// =================== AUTENTICAÇÃO ===================
app.post('/api/auth/login', loginLimiter, (req, res) => {
  const { email, senha } = req.body || {};
  const u = auth.buscarUsuarioPorEmail(email);
  if (!u || !auth.verificarSenha(senha || '', u.senha_hash)) {
    return res.status(401).json({ erro: 'E-mail ou senha incorretos' });
  }
  const { token, csrf } = auth.criarSessao(u.id);
  auth.setCookieSessao(res, token);
  res.json({ usuario: { id: u.id, nome: u.nome, email: u.email, papel: u.papel }, csrf });
});

app.post('/api/auth/logout', auth.requireAuth, (req, res) => {
  if (req.cookies && req.cookies[auth.COOKIE_NOME]) auth.destruirSessao(req.cookies[auth.COOKIE_NOME]);
  auth.limparCookieSessao(res);
  res.json({ ok: true });
});

// quem sou eu (a UI chama no carregamento p/ saber se há sessão)
app.get('/api/auth/me', (req, res) => {
  const s = auth.obterSessao(req.cookies && req.cookies[auth.COOKIE_NOME]);
  if (!s) return res.status(401).json({ erro: 'Não autenticado' });
  res.json({ usuario: { id: s.usuario_id, nome: s.nome, email: s.email, papel: s.papel }, csrf: s.csrf });
});

// troca da própria senha (qualquer usuário logado, via sessão)
app.put('/api/auth/senha', auth.requireAuth, auth.csrfProtect, (req, res) => {
  if (req.principal.credencial !== 'sessao') {
    return res.status(403).json({ erro: 'Apenas usuários logados na interface' });
  }
  const token = req.cookies && req.cookies[auth.COOKIE_NOME];
  res.json(auth.trocarPropriaSenha(req.principal.id, req.body || {}, token));
});

// =================== USUÁRIOS (somente admin, via sessão) ===================
app.get('/api/usuarios', auth.requireAuth, auth.requireAdmin, (req, res) => {
  res.json(auth.listarUsuarios());
});

app.post('/api/usuarios', auth.requireAuth, auth.csrfProtect, auth.requireAdmin, (req, res) => {
  const { nome, email, senha, papel } = req.body || {};
  res.status(201).json(auth.cadastrarUsuario({ nome, email, senha, papel }));
});

app.put('/api/usuarios/:id', auth.requireAuth, auth.csrfProtect, auth.requireAdmin, (req, res) => {
  const { nome, papel } = req.body || {};
  res.json(auth.atualizarUsuario(req.params.id, { nome, papel }));
});

// admin redefine a senha de outra pessoa (derruba as sessões dela)
app.put('/api/usuarios/:id/senha', auth.requireAuth, auth.csrfProtect, auth.requireAdmin, (req, res) => {
  res.json(auth.redefinirSenha(req.params.id, (req.body || {}).senha));
});

app.delete('/api/usuarios/:id', auth.requireAuth, auth.csrfProtect, auth.requireAdmin, (req, res) => {
  res.json(auth.excluirUsuario(req.params.id, req.principal.id));
});

// =================== API KEYS (somente admin, via sessão) ===================
app.get('/api/keys', auth.requireAuth, auth.requireAdmin, (req, res) => {
  res.json(auth.listarApiKeys());
});
app.post('/api/keys', auth.requireAuth, auth.csrfProtect, auth.requireAdmin, (req, res) => {
  const nome = (req.body.nome || '').trim();
  if (!nome) return res.status(400).json({ erro: 'Dê um nome para a integração' });
  const k = auth.criarApiKey({ nome, criadaPor: req.principal.id });
  res.status(201).json(k); // inclui a chave em texto — mostrada UMA vez
});
app.delete('/api/keys/:id', auth.requireAuth, auth.csrfProtect, auth.requireAdmin, (req, res) => {
  const n = auth.revogarApiKey(req.params.id);
  if (!n) return res.status(404).json({ erro: 'Chave não encontrada' });
  res.json({ ok: true });
});

// =================== CLIENTES (tudo protegido — delega ao crm-service) ===================
app.get('/api/clientes', auth.requireAuth, (req, res) => {
  res.json(crm.listarClientes());
});

app.get('/api/clientes/:id', auth.requireAuth, (req, res) => {
  res.json(crm.obterCliente(req.params.id));
});

app.post('/api/clientes', auth.requireAuth, auth.csrfProtect, (req, res) => {
  res.status(201).json(crm.criarCliente(req.body, autorDe(req)));
});

app.put('/api/clientes/:id', auth.requireAuth, auth.csrfProtect, (req, res) => {
  res.json(crm.atualizarCliente(req.params.id, req.body));
});

app.put('/api/clientes/:id/etapa', auth.requireAuth, auth.csrfProtect, (req, res) => {
  res.json(crm.moverEtapa(req.params.id, req.body || {}));
});

// LGPD: exportar (protegido) — inclui as conversas vinculadas, que também são dado do titular
app.get('/api/clientes/:id/export', auth.requireAuth, (req, res) => {
  const cliente = conversas.exportarClienteCompleto(req.params.id);
  res.setHeader('Content-Disposition', `attachment; filename="cliente-${req.params.id}.json"`);
  res.json(cliente);
});

// LGPD: excluir — leva junto conversas e mensagens do titular
app.delete('/api/clientes/:id', auth.requireAuth, auth.csrfProtect, (req, res) => {
  res.json(conversas.excluirClienteCompleto(req.params.id));
});

// =================== INTERACOES ===================
app.get('/api/clientes/:id/interacoes', auth.requireAuth, (req, res) => {
  res.json(crm.listarInteracoes(req.params.id));
});

app.post('/api/clientes/:id/interacoes', auth.requireAuth, auth.csrfProtect, (req, res) => {
  res.status(201).json(crm.registrarInteracao(req.params.id, req.body.texto, autorDe(req)));
});

// =================== CONVERSAS (canal de entrada) ===================
// Mesma proteção do resto: leitura exige credencial (sessão ou chave de API), escrita
// exige CSRF quando vem da interface. Nenhuma rota cria lead sozinha — o handoff é
// sempre um ato confirmado, e a autoria sai da credencial (autorDe).
app.get('/api/conversas', auth.requireAuth, (req, res) => {
  res.json(conversas.listarConversas({ estado: req.query.estado }));
});

app.get('/api/conversas/:id', auth.requireAuth, (req, res) => {
  res.json(conversas.obterConversa(req.params.id));
});

app.get('/api/conversas/:id/mensagens', auth.requireAuth, (req, res) => {
  res.json(conversas.listarMensagens(req.params.id));
});

// handoff: a conversa vira cliente novo
app.post('/api/conversas/:id/handoff', auth.requireAuth, auth.csrfProtect, (req, res) => {
  res.status(201).json(conversas.criarLead(req.params.id, req.body || {}, autorDe(req)));
});

// vincula a um cliente que já existe
app.post('/api/conversas/:id/vincular', auth.requireAuth, auth.csrfProtect, (req, res) => {
  const { cliente_id } = req.body || {};
  if (!cliente_id) return res.status(400).json({ erro: 'Informe o cliente_id' });
  res.json(conversas.vincular(req.params.id, cliente_id));
});

app.post('/api/conversas/:id/arquivar', auth.requireAuth, auth.csrfProtect, (req, res) => {
  res.json(conversas.arquivar(req.params.id));
});

app.post('/api/conversas/:id/desarquivar', auth.requireAuth, auth.csrfProtect, (req, res) => {
  res.json(conversas.desarquivar(req.params.id));
});

// =================== CANAL: configuração (somente admin) ===================
// Devolve só o que NÃO é segredo: credencial e segredo do webhook vivem no .env e
// nunca saem por aqui — a tela vê apenas se estão presentes (FR-015).
app.get('/api/canal/whatsapp', auth.requireAuth, auth.requireAdmin, (req, res) => {
  res.json(whatsapp.configPublica(`${req.protocol}://${req.get('host')}`));
});

app.post('/api/canal/whatsapp/testar', auth.requireAuth, auth.csrfProtect, auth.requireAdmin, async (req, res, next) => {
  try {
    res.json(await whatsapp.testarConexao());
  } catch (e) {
    next(e);
  }
});

// =================== TELA "HOJE" ===================
app.get('/api/hoje', auth.requireAuth, (req, res) => {
  res.json(crm.acoesHoje());
});

// =================== DASHBOARD ===================
app.get('/api/dashboard', auth.requireAuth, (req, res) => {
  res.json(crm.dashboard());
});

// ---- documentação da API: Scalar em /docs (+ spec cru em /openapi.yaml) ----
app.get('/openapi.yaml', (req, res) => {
  res.type('text/yaml').sendFile(path.join(__dirname, 'openapi.yaml'));
});

// Bundle local do Scalar. Imutável por versão do pacote, então cacheia forte.
app.get('/docs/scalar.js', (req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  res.sendFile(SCALAR_BUNDLE);
});

// Nota sobre o console desta página: o Scalar tenta consultar o registry dele
// (api.scalar.com/vector/registry/*), um catálogo de APIs públicas que não serve
// para nada numa doc auto-hospedada. A CSP bloqueia — e deve continuar bloqueando.
// Os dois erros no console são o efeito visível disso; NÃO libere connect-src
// para silenciá-los: seria abrir a doc para um terceiro sem ganho nenhum.
app.get('/docs', (req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${openapiSpec.info.title} — Documentação</title>
  <!-- Mesma Inter do app, de uma origem que a CSP já permite. O Scalar buscaria
       as próprias fontes em fonts.scalar.com, que a CSP bloqueia (e que vazaria
       o IP de quem lê a doc) — por isso withDefaultFonts: false abaixo. -->
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <style>
    :root { --scalar-font: 'Inter', system-ui, sans-serif; --scalar-font-code: 'JetBrains Mono', monospace; }
    body { margin: 0; font-family: var(--scalar-font); }
  </style>
</head>
<body>
  <div id="app"></div>
  <script src="/docs/scalar.js"></script>
  <script>
    Scalar.createApiReference('#app', {
      url: '/openapi.yaml',
      theme: 'default',
      withDefaultFonts: false,
      documentDownloadType: 'yaml',
      // pré-seleciona a chave de API no botão Authorize (caminho de automação).
      // persistAuth fica desligado de propósito: nada de credencial no localStorage.
      authentication: { preferredSecurityScheme: 'bearerAuth' },
    });
  </script>
</body>
</html>`);
});

// caminho antigo do Swagger UI — mantido para não quebrar links já compartilhados
app.get('/api-docs', (req, res) => res.redirect(301, '/docs'));

// ---- bootstrap assíncrono: monta o servidor MCP (ESM) e só então estáticos + erro + listen ----
async function iniciar() {
  // Servidor MCP autenticado: o módulo é ESM, carregado por import() dinâmico a partir do CommonJS.
  // requireBearer garante que nenhuma ferramenta executa sem credencial válida (sem anônimo).
  const { criarHandlerMcp } = await import('./mcp/server.mjs');
  // Catálogo único de serviço para as ferramentas: clientes/funil (crm-service) e
  // canal de entrada (conversas-service) no mesmo objeto, para que o agente tenha a
  // mesma superfície que a interface (paridade — Princípio III).
  const handlerMcp = criarHandlerMcp({ crmService: { ...crm, ...conversas } });
  app.post('/mcp', mcpLimiter, auth.requireBearer, (req, res) => handlerMcp(req, res));

  // ---- arquivos estáticos (front) ----
  app.use(express.static(path.join(__dirname, 'public')));

  // ---- handler global de erros (não derruba o processo) ----
  app.use((err, req, res, next) => {
    // erros de domínio (crm-service) e de gestão de acesso (auth) viram
    // 400/403/404/409 de negócio, em vez de 500 genérico
    if (err instanceof crm.ErroDominio || err instanceof auth.ErroAuth) {
      return res.status(err.status).json({ erro: err.message });
    }
    console.error('Erro:', err.message);
    res.status(500).json({ erro: 'Erro interno' });
  });

  auth.bootstrapAdmin();
  app.listen(PORT, () => console.log(`Mini CRM rodando em http://localhost:${PORT}`));
}

iniciar().catch((e) => {
  console.error('Falha ao iniciar:', e);
  process.exit(1);
});
