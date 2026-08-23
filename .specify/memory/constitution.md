<!--
Sync Impact Report
==================
Version change: 1.0.0 → 2.0.0
Bump rationale: MAJOR. Os princípios foram renumerados e redefinidos — segurança e
privacidade passam de II para I por decisão explícita ("segurança de dados em primeiro
lugar"), simplicidade desce de I para VI, e um princípio novo de reuso entra como IV. A
seção técnica deixa de descrever uma única stack e passa a governar duas camadas (vigente
e de destino) com regra de transição obrigatória. Um plano aprovado sob a v1.0.0 não é
automaticamente conforme à v2.0.0 — daí a incompatibilidade que exige MAJOR.

Modified principles:
  - I. Simplicidade Sob Medida (MVP-First) → VI. Simplicidade Sob Medida (MVP-First)
  - II. Segurança e Privacidade por Padrão (LGPD-First) → I. Segurança e Privacidade por
    Padrão (LGPD-First) — NÃO NEGOCIÁVEL; ampliado com validação de entrada, escape de
    saída, CSP sem 'unsafe-inline' e anonimização efetiva do titular
  - III. Interface Dupla — Pessoas e IA (API-First) → III. Um Domínio, Duas Portas
    (Pessoas e IA); ampliado com paridade testada e confirmação humana em ação irreversível
  - IV. Auditoria Confiável e Autenticada → II. Autoria e Auditoria Derivadas da Credencial;
    ampliado com histórico de etapas e log de chamadas de ferramenta de agente
  - V. Documentação como Contrato Vivo → V. Documentação como Contrato Vivo (intenção
    preservada; ampliado com o teste de paridade rota ↔ contrato)

Added sections:
  - IV. Reuso Antes de Reescrita (princípio novo)
  - Restrições Técnicas & Stack → "Stack de destino" e "Regra de transição"
  - Fluxo de Desenvolvimento & Portões de Qualidade → Definition of Done da stack de destino

Removed sections: none

Templates requiring updates:
  - ✅ .specify/templates/plan-template.md — "Constitution Check" e Complexity Tracking
    referenciam a constituição de forma genérica; alinhado, sem mudança.
  - ✅ .specify/templates/spec-template.md — nenhuma seção obrigatória criada ou removida.
  - ✅ .specify/templates/tasks-template.md — categorias existentes cobrem os princípios.
  - ✅ .specify/templates/checklist-template.md — alinhado, sem mudança.
  - ✅ CLAUDE.md — aponta para o plano corrente como guia de runtime; alinhado.

Follow-up TODOs:
  - TODO(DATA_ALVO_MIGRACAO): a data-alvo da migração para a stack de destino não está
    registrada nos documentos consultados. Deve ser fixada no plano da feature de migração,
    não nesta constituição.
-->

# Mini CRM — Consultoria & IA Generativa Constitution

## Core Principles

### I. Segurança e Privacidade por Padrão (LGPD-First) — NÃO NEGOCIÁVEL

Segurança de dados precede qualquer outro critério: prazo, elegância ou conveniência de
tela. Nenhuma decisão de produto revoga uma regra desta seção.

- **Nenhuma rota de dados anônima.** Ausência de credencial válida → `401`. As únicas
  exceções admitidas são rotas que não expõem dado de negócio: verificação de saúde,
  documentação da API, o próprio contrato e o login — este com limite agressivo de
  tentativas.
- **Entrada é rejeitada, nunca corrigida em silêncio.** Enum fora da lista, e-mail
  malformado ou data fora de `YYYY-MM-DD` retornam `400` com mensagem clara, **em todos os
  caminhos de escrita**. Coerção silenciosa é proibida: ela transforma erro de integração
  em dado errado.
- **Saída é escapada antes do DOM.** Todo dado dinâmico passa por uma função única de
  escape antes de qualquer `innerHTML`. A CSP mantém `script-src 'self'` **sem
  `'unsafe-inline'`**, o que exige eventos por delegação e proíbe handler inline em
  atributo. São duas camadas independentes, e nenhuma delas dispensa a outra.
- **Consulta parametrizada em 100% dos acessos ao banco**, whitelist explícita de campos em
  toda escrita (sem mass assignment), limite de tamanho de payload e limite de requisições
  por credencial.
- **Credenciais.** Senha com hash bcrypt de custo ≥ 12 e mínimo de 8 caracteres; chaves e
  tokens guardados apenas como hash e comparados em tempo constante; nenhuma credencial em
  `localStorage` ou `sessionStorage`; sessão em cookie `httpOnly`, `SameSite=Lax` e `Secure`
  em produção; HTTPS obrigatório com HSTS ativo.
- **Segredos** vivem apenas em variáveis de ambiente fora do versionamento e fora da imagem
  do container. Nenhum dado pessoal e nenhum segredo aparece em log.
- **Direitos do titular** — exportar e excluir todos os dados de um cliente — DEVEM
  permanecer disponíveis por API e por ferramenta de agente. Onde houver exclusão lógica,
  ela é recurso operacional: o pedido do titular exige anonimização efetiva dos dados
  pessoais, não apenas marcação de exclusão.
- **Entrada vinda de agente de IA é entrada não confiável**, tratada com o mesmo rigor de um
  formulário público.

**Rationale:** o sistema guarda dados pessoais e sigilo comercial de terceiros, incluindo
clientes do setor público. Um agente de IA escreve nessa base, então o conteúdo do banco não
é mais confiável por origem — o que torna validação de entrada e escape de saída defesas de
primeira linha, não polimento.

### II. Autoria e Auditoria Derivadas da Credencial

A identidade do autor de cada escrita DEVE ser derivada do tipo de credencial efetivamente
autenticada — sessão → `humano`, credencial de máquina → `ia` — e NUNCA de um header ou
campo do corpo controlado pelo cliente. Nenhum `inputSchema` de ferramenta de agente aceita
campo de autoria.

- Cada registro grava quem criou e quando; toda mudança de etapa ou resultado gera linha de
  histórico com etapa anterior, nova, autor e momento.
- A trilha de auditoria é **somente leitura** pela aplicação: não existe endpoint que a edite
  ou apague. Ela sobrevive à exclusão do titular e, por isso, registra o **campo** alterado,
  nunca o dado pessoal antigo.
- Credenciais de máquina são emitidas por integração, revogáveis individualmente e registram
  o último uso.
- Toda chamada de ferramenta por agente é registrada com a ferramenta usada, o cliente que
  chamou, o resultado, o tempo de execução e quem confirmou quando houve confirmação — os
  argumentos entram como hash, nunca em valor cru.

**Rationale:** uma trilha que o chamador pode falsificar não tem valor nenhum. O sistema
precisa responder, meses depois, a uma pergunta específica: quem fez isso, o agente ou uma
pessoa — e quem autorizou.

### III. Um Domínio, Duas Portas (Pessoas e IA)

Toda capacidade de negócio DEVE existir em uma única camada de domínio, compartilhada pelas
duas portas de entrada: a interface, para pessoas, e a API e o conector de agente, para
máquinas. As rotas traduzem HTTP; as ferramentas traduzem o protocolo do agente. **Nenhuma
regra de negócio existe fora da camada de domínio.**

- Comportamento divergente entre as duas portas diante da mesma entrada é **bug**, e a
  paridade é verificada por teste automatizado, não por inspeção.
- Os planos de credencial são distintos e não se misturam: sessão em cookie mais token CSRF
  para pessoas; credencial por integração para máquinas. Credencial de máquina não aparece
  no navegador; credencial de pessoa não é reaproveitada por automação.
- Administração de contas humanas não é exposta a máquinas — máquinas operam o CRM, não
  administram quem tem acesso a ele.
- Ação destrutiva ou irreversível exige confirmação humana explícita, sinalizada na própria
  ferramenta. O agente propõe; a pessoa aprova.
- A resolução de credencial fica isolada atrás de um único ponto, para que o esquema de
  autorização possa evoluir sem invalidar integrações já emitidas.

**Rationale:** a IA opera o CRM com as mesmas capacidades de uma pessoa. Duas implementações
do mesmo comportamento divergem sempre — e a divergência aparece primeiro como dado
inconsistente, não como erro na tela.

### IV. Reuso Antes de Reescrita

Antes de criar componente, função, rota ou ferramenta, DEVE-SE procurar o que já existe e
estendê-lo. Criar um segundo caminho para um comportamento já implementado é decisão que
exige justificativa registrada na Complexity Tracking do plano.

- **Interface:** componentes e tokens do Design System são a fonte única de cor, raio,
  sombra, espaçamento e tipografia. Valor cru dentro de regra de componente é revisão
  reprovada. Nenhum recurso externo — sem CDN de script, sem framework de CSS, sem
  biblioteca de gráficos —, porque isso é o que mantém `script-src` em `'self'`.
- **Contrato de API:** estruturas repetidas vivem em `components/` (schemas, parâmetros e
  respostas reutilizáveis); estrutura duplicada inline no contrato é reprovada.
- **Domínio:** uma implementação por comportamento, consumida por todas as portas.
- **Padrões transversais:** adaptador por provedor externo, procedimento de migração e
  contrato de eventos entre módulos são reaproveitados como estão — cada nova integração
  implementa a interface existente em vez de inventar a sua.
- **Estado desenhado:** vazio, carregando, erro e sucesso já têm forma definida; toda tela
  nova reusa esses estados antes de ser considerada pronta.

**Rationale:** o produto é mantido por uma pessoa com apoio de agentes, e agentes duplicam
com facilidade. Reuso não é economia de digitação: é o que mantém uma correção de segurança
valendo em todos os lugares onde o comportamento aparece.

### V. Documentação como Contrato Vivo

A API DEVE ter contrato versionado no repositório, cobrindo 100% das rotas de negócio,
validado na inicialização — o servidor não sobe com contrato inválido — e servido para
consulta a partir do próprio aplicativo, com o pacote hospedado localmente.

- Um teste automatizado garante que toda rota registrada existe no contrato e vice-versa. A
  lista de exclusão é explícita, versionada, e cada entrada nova traz justificativa no
  próprio arquivo de teste.
- Qualquer mudança de comportamento de endpoint, de schema ou de regra de validação
  atualiza, **no mesmo conjunto de alterações**, o contrato e os documentos afetados.
- Documentação divergente do código é **defeito**, não pendência.

**Rationale:** agentes e integrações de terceiros consomem o contrato documentado, não o
código. Contrato desatualizado produz integração quebrada em silêncio — e com repositórios
escritos por agentes, é onde a divergência começa.

### VI. Simplicidade Sob Medida (MVP-First)

Toda funcionalidade DEVE começar pelo menor incremento que resolve uma dor real; adições
"porque um dia pode ser útil" são proibidas.

- **Nada entra no produto que não esteja no PRD.** Necessidade que aparecer durante a
  construção vira linha no roadmap, não puxadinho no código.
- Um processo, um deploy, um banco, enquanto isso atender ao escopo.
- Cada dependência nova DEVE resolver um problema concreto que código próprio simples não
  resolveria bem, e entra com justificativa escrita.
- Substituir qualquer item da stack vigente DEVE ser registrado na Complexity Tracking do
  plano, com a alternativa simples e o motivo da rejeição.

**Rationale:** a ferramenta é operada por uma pessoa só. Complexidade desnecessária custa
manutenção que ninguém tem folga para pagar.

## Restrições Técnicas & Stack

O produto vive em duas camadas: a **stack vigente**, que governa o código de hoje, e a
**stack de destino**, definida pelo contrato comum do programa, para onde a migração aponta.
As duas valem ao mesmo tempo — a vigente como lei do código existente, a de destino como
alvo obrigatório de toda reescrita.

### Stack vigente — CRM v2 (PRD de Reconstrução)

- **Runtime e HTTP:** Node.js 20 LTS + Express 4, com ponto de entrada único.
- **Persistência:** SQLite via `better-sqlite3`, modo WAL e chaves estrangeiras ativas; o
  arquivo de banco vive em diretório configurável apontado para volume persistente.
- **Autenticação e segurança:** `bcryptjs` e `crypto` nativo; `helmet` com CSP,
  `express-rate-limit` em três níveis (API, login e endpoint de agente) e `cookie-parser`.
- **Conector de agente:** `@modelcontextprotocol/sdk` sobre Streamable HTTP, no mesmo
  processo, exigindo credencial Bearer válida.
- **Contrato e documentação:** OpenAPI 3.1 versionado, validado no boot, com interface
  interativa servida por pacote local.
- **Validação:** `zod` para schemas de ferramentas e de entrada.
- **Front-end:** HTML, CSS e JavaScript puros, sem framework e sem etapa de build; gráficos
  em SVG gerado no próprio front.
- **Testes:** `node:test` e `supertest`.
- **Deploy:** imagem Docker multi-estágio executando como usuário não-root, atrás de proxy
  reverso com TLS terminado na borda.

### Stack de destino — contrato comum do programa AS/IA Avançado

- **Banco:** Supabase (Postgres 15+) com RLS ativa em **todas** as tabelas de negócio; toda
  tabela carrega `org_id` obrigatório e a política padrão restringe pelo `org_id` do token.
- **Autenticação:** Supabase Auth como fonte do `org_id`; a chave de serviço existe apenas
  no backend e nunca chega ao cliente.
- **API:** FastAPI (Python 3.11+) com Pydantic v2, tendo o OpenAPI gerado do código como
  contrato do agente.
- **Acesso a dados:** SQLAlchemy 2.0 com migrações versionadas em Alembic, reversíveis.
- **Front-end:** Vite + React consumindo a API.
- **Conector de agente:** um servidor MCP por aplicação, Streamable HTTP com OAuth 2.1 —
  PKCE obrigatório, indicação de recurso no token e recusa de token que não tenha sido
  emitido para aquele servidor. Token repassado de outro serviço é rejeitado.
- **Integração entre módulos:** tabela de eventos de domínio como contrato único.
- **Operação:** jobs agendados no servidor, deploy em VPS com Docker Compose e TLS, log
  estruturado em JSON e rota de saúde.
- **Dados e tempo:** fuso canônico America/Sao_Paulo com persistência em UTC; dinheiro em
  decimal de precisão fixa, nunca ponto flutuante; todo registro com criação, atualização e
  autor.
- **Escrita idempotente:** toda operação de escrita aceita chave de idempotência; repetição
  devolve o mesmo resultado sem duplicar registro.
- **Limites de agente:** teto de requisições e de escritas por credencial, tempo máximo de
  execução por ferramenta, tamanho máximo de resposta e número máximo de ferramentas por
  servidor — com o escopo de dados sempre limitado pelo `org_id` do token.

### Regra de transição

- Enquanto a migração não acontecer, **a stack vigente é a lei**: código novo escrito nela
  não pode ser reprovado por não usar tecnologia de destino.
- A migração de dados segue o procedimento do contrato comum, nesta ordem: inventário de
  tabelas e volumes; mapa de tipos; schema novo criado por migração versionada, nunca por
  cópia direta; carga em área de staging; **reconciliação** com contagem por tabela,
  somatório de valores e amostras comparadas uma a uma; e só então promoção a produção,
  congelando a base anterior como backup datado. Nada é apagado.
- Toda feature planejada antes da migração DEVE declarar no plano como atenderá, depois
  dela, às regras já conhecidas: isolamento por organização, autoria derivada da credencial,
  escrita idempotente e auditoria de agente. Decisão que inviabilize qualquer uma dessas é
  violação constitucional, não dívida técnica.
- Adotar antecipadamente um item da stack de destino é permitido e não exige justificativa;
  abandonar um item dela exige emenda a esta constituição.

## Fluxo de Desenvolvimento & Portões de Qualidade

- O desenvolvimento segue o fluxo Spec Kit: **constitution → specify → plan → tasks →
  implement**. Cada feature nasce de uma especificação antes do código.
- O **Constitution Check** do plano DEVE passar antes da Phase 0 e ser reverificado após o
  design; violações vão para a Complexity Tracking com justificativa explícita.
- **Portão de segurança:** antes de tocar em dados reais de clientes, uma revisão DEVE
  confirmar a aderência aos Princípios I e II e terminar sem achado alto ou crítico.
- **Testes obrigatórios:** camada de domínio, autenticação e autorização, paridade entre a
  API e o conector de agente, e paridade entre rotas e contrato. A suíte verde é condição
  para considerar qualquer tarefa concluída.
- **Interface:** todo fluxo navegável por teclado, contraste mínimo AA, rótulo acessível em
  controle sem texto, e layout sem rolagem horizontal de 360 px a 1920 px. Toda ação tem
  retorno visual e toda ação destrutiva pede confirmação.
- **Operação:** rota de saúde consumida pelo orquestrador do container, log estruturado sem
  dado pessoal, e backup cuja **restauração foi ensaiada em ambiente limpo** — backup não
  testado não conta como backup.
- **Definition of Done na stack de destino:** migrações aplicadas e reversíveis com reversão
  testada; RLS ativa e verificada com duas organizações distintas; endpoints no contrato com
  exemplos de payload; conector de agente publicado, autenticado e conectável de fora;
  deploy com HTTPS válido e saúde verde; job agendado rodando com a máquina de
  desenvolvimento desligada; e documento de operação descrevendo como subir, derrubar e
  restaurar.
- Cada fase termina com commit próprio, mensagem descritiva e documentação atualizada no
  mesmo conjunto de alterações.

## Governance

Esta constituição supersede outras práticas. Em conflito entre uma decisão pontual e um
princípio aqui descrito, o princípio prevalece. Em conflito entre princípios, o Princípio I
prevalece — segurança de dados não é negociada contra prazo, escopo ou estética.

Emendas exigem: registro neste arquivo, justificativa explícita, incremento de versão e
propagação aos artefatos dependentes (templates de plan, spec, tasks e checklist, e
documentos afetados).

Versionamento segue semântica explícita:

- **MAJOR:** remoção ou redefinição incompatível de um princípio ou de regra de governança.
- **MINOR:** novo princípio ou seção, ou expansão material de orientação existente.
- **PATCH:** clarificações, ajustes de redação e correções não semânticas.

Conformidade: todo plano e toda revisão de mudança DEVEM verificar a aderência aos
princípios; complexidade fora do padrão DEVE ser justificada na Complexity Tracking. Para
orientação de runtime durante o desenvolvimento, os agentes consultam `CLAUDE.md` e o plano
corrente da feature.

**Version**: 2.0.0 | **Ratified**: 2026-06-06 | **Last Amended**: 2026-08-23
