# Feature Specification: Canal de Entrada WhatsApp — Conversa vira Lead

**Feature Branch**: `002-whatsapp-canal-entrada`

**Created**: 2026-08-16

**Status**: Draft

**Input**: Fase F1 do [Roadmap](../../docs/ROADMAP.md) — "Canal de entrada: WhatsApp". O lead chega
pelo WhatsApp, a conversa acontece lá, e o CRM só fica sabendo se alguém digitar tudo de novo.
Na prática, ninguém digita.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Conversa do WhatsApp aparece no CRM (Priority: P1)

Uma pessoa manda mensagem para o número de WhatsApp do consultor. A mensagem chega ao CRM
sozinha, agrupada por número em uma conversa, com o histórico na ordem em que aconteceu. O
consultor abre a tela **Conversas** e vê quem falou com ele, o que foi dito e quando — sem ter
digitado nada.

**Why this priority**: É a fundação da fase. Sem receber a mensagem, nenhuma outra história
existe. Entregue sozinha já resolve uma dor real: hoje a conversa vive só no celular, e quem
não estava no aparelho não sabe que ela aconteceu.

**Independent Test**: Enviar uma mensagem ao número conectado e verificar que ela aparece na
tela Conversas em segundos, com telefone, nome do perfil e texto. Reenviar o mesmo evento
(provedores repetem) e verificar que continua existindo **uma** mensagem. Chamar o endereço de
recebimento sem credencial válida e verificar que é recusado.

**Acceptance Scenarios**:

1. **Given** o canal configurado e conectado, **When** alguém envia uma mensagem de texto ao
   número, **Then** a mensagem aparece na tela Conversas em menos de 10 segundos, dentro de uma
   conversa identificada por telefone e nome do perfil.
2. **Given** uma conversa já existente com aquele número, **When** chega uma mensagem nova,
   **Then** ela entra na mesma conversa, e não em uma nova.
3. **Given** uma mensagem já recebida, **When** o provedor reenvia exatamente o mesmo evento,
   **Then** o CRM mantém um único registro e não duplica o histórico.
4. **Given** uma chamada ao endereço de recebimento sem assinatura válida do provedor,
   **When** ela é processada, **Then** é recusada e nada é gravado.
5. **Given** uma mensagem de áudio, imagem ou documento, **When** ela chega, **Then** a conversa
   registra o tipo recebido, mesmo sem transcrever o conteúdo.

---

### User Story 2 - Conversa vira lead, por decisão de uma pessoa (Priority: P2)

O consultor olha a fila de conversas e decide o que fazer com cada uma: virar lead novo,
vincular a um cliente que já existe, ou arquivar porque não é assunto de negócio. Ao virar
lead, a ficha nasce preenchida com o que a conversa já sabe, e o histórico da conversa entra
como interações do cliente.

**Why this priority**: É onde o canal vira valor de CRM — conversa solta não é funil. Depende
da US1 existir. Deliberadamente separada: **nem toda conversa é lead**, e criar lead automático
polui a base a ponto de a ferramenta perder utilidade em uma semana.

**Independent Test**: Com conversas na fila, transformar uma em lead e verificar que o cliente
aparece no funil com origem WhatsApp e com o histórico anexado; vincular outra a um cliente
existente e verificar que o histórico entrou na ficha certa; arquivar uma terceira e verificar
que ela sai da fila e pode voltar.

**Acceptance Scenarios**:

1. **Given** uma conversa na fila, **When** o consultor escolhe transformá-la em lead, **Then**
   a ficha de novo cliente abre pré-preenchida com nome do perfil, telefone e origem WhatsApp.
2. **Given** essa ficha salva, **When** o cliente é criado, **Then** a conversa fica vinculada a
   ele e todo o histórico da conversa passa a constar como interações da ficha.
3. **Given** uma conversa cujo telefone já pertence a um cliente cadastrado, **When** ela aparece
   na fila, **Then** o CRM sugere o vínculo com aquele cliente antes de permitir criar duplicata —
   e a vinculação só acontece se uma pessoa confirmar.
4. **Given** uma conversa sem interesse comercial, **When** o consultor a arquiva, **Then** ela
   sai da fila, sem virar lead, e pode ser desarquivada depois.
5. **Given** uma conversa já vinculada a um cliente, **When** chegam mensagens novas, **Then**
   elas continuam entrando naquela conversa e ficam visíveis na ficha do cliente.

---

### User Story 3 - Dono conecta e troca o provedor sem depender de quem programou (Priority: P3)

O dono do CRM vê e administra o canal na interface: qual provedor está em uso, qual número está
conectado, se a credencial já está presente no ambiente, e qual endereço de recebimento ele deve
cadastrar no painel do provedor. Dali mesmo ele testa a conexão. Se um dia trocar de fornecedor,
troca a configuração e refaz o teste.

> **Nota de desenho** (ver [research.md](research.md), R5): a credencial do provedor **não** é
> digitada nem exibida na interface — ela vive no arquivo de ambiente, como manda a constituição
> ("segredos vivem apenas em `.env`"). A tela administra o que não é segredo e mostra o estado da
> credencial.

**Why this priority**: Necessária para operar de verdade, mas o canal pode ser exercitado antes
por configuração de ambiente. Depende de US1 estar de pé.

**Independent Test**: Configurar o provedor pela tela, executar o teste de conexão e verificar o
resultado; recarregar a tela e verificar que a credencial não é exibida de novo; trocar o
provedor e verificar que o recebimento continua funcionando.

**Acceptance Scenarios**:

1. **Given** o dono autenticado como administrador, **When** ele abre a configuração do WhatsApp,
   **Then** vê provedor, endereço, número conectado, o endereço de recebimento gerado pelo CRM e
   se a credencial está presente no ambiente.
2. **Given** a credencial configurada no ambiente, **When** a tela é carregada ou qualquer consulta
   da API é feita, **Then** o valor da credencial **nunca** é exibido nem devolvido — apenas o
   estado "presente" ou "ausente".
3. **Given** a configuração preenchida, **When** o dono aciona o teste de conexão, **Then** o CRM
   informa com clareza se o canal está conectado ou qual é o problema.
4. **Given** um usuário sem papel de administrador, **When** ele tenta ver ou alterar a
   configuração, **Then** o acesso é negado.

---

### User Story 4 - Agente de IA trabalha a fila de conversas (Priority: P4)

Um agente de IA autenticado lista as conversas em aberto, lê o histórico e — quando o caso é
claramente comercial — transforma a conversa em lead. A criação fica registrada como feita por
IA, aparecendo na proporção humano × IA que o dashboard já mostra.

**Why this priority**: Mantém a paridade entre pessoas e máquinas que a constituição exige, mas
só faz sentido depois que o fluxo humano estiver de pé.

**Independent Test**: Com credencial de agente, listar conversas, ler o histórico de uma delas e
criar um lead a partir dela; verificar na ficha que a autoria ficou registrada como IA.

**Acceptance Scenarios**:

1. **Given** um agente autenticado, **When** ele lista as conversas em aberto, **Then** recebe a
   mesma fila que a interface mostra.
2. **Given** um agente autenticado, **When** ele transforma uma conversa em lead, **Then** o
   cliente é criado com autoria de IA e a conversa fica vinculada.
3. **Given** um agente sem credencial válida, **When** ele tenta qualquer operação de conversa,
   **Then** o acesso é negado e nenhum dado é devolvido.

---

### Edge Cases

- **Mensagem de grupo**: conversas de grupo não são atendimento comercial 1:1 e ficam fora do
  escopo — são descartadas no recebimento, sem criar conversa.
- **Contato sem nome de perfil**: a conversa é identificada só pelo telefone; o handoff exige que
  a pessoa preencha o nome antes de salvar o lead.
- **Mensagem sem texto** (só imagem, áudio ou documento): a conversa registra o tipo e a
  referência da mídia; o histórico mostra que houve uma mensagem daquele tipo.
- **Conversa arquivada recebe mensagem nova**: volta para a fila, porque o assunto foi retomado.
- **Telefone com formatos diferentes** (com e sem código do país, com e sem nono dígito): precisam
  ser reconhecidos como o mesmo contato, senão o mesmo cliente vira duas conversas.
- **Cliente vinculado é excluído** (direito LGPD): a conversa não pode ser apagada por acidente
  nem ficar apontando para um cliente que não existe mais.
- **Provedor fora do ar ou credencial trocada**: o CRM não pode falhar silenciosamente — a
  configuração precisa mostrar que o canal está desconectado.
- **Enxurrada de mensagens**: um volume anormal de eventos não pode derrubar o CRM nem travar a
  interface.

## Requirements *(mandatory)*

### Functional Requirements

**Recebimento**

- **FR-001**: O sistema DEVE expor um endereço de recebimento de mensagens por provedor, e DEVE
  recusar qualquer chamada sem assinatura válida do provedor, sem gravar nada.
- **FR-002**: O sistema DEVE responder ao provedor imediatamente e processar a mensagem em
  seguida, para que o provedor não interprete demora como falha e reenvie.
- **FR-003**: O sistema DEVE ignorar eventos repetidos, identificando a mensagem pelo
  identificador que o provedor atribui a ela.
- **FR-004**: O sistema DEVE agrupar mensagens por número de telefone em uma conversa, criando a
  conversa na primeira mensagem daquele número.
- **FR-005**: O sistema DEVE registrar, para cada mensagem, a direção (entrada ou saída), o tipo
  (texto, imagem, áudio, documento, contato), o texto quando houver, a referência da mídia quando
  houver e o momento em que aconteceu.
- **FR-006**: O sistema DEVE descartar mensagens de grupo sem criar conversa.
- **FR-007**: O sistema DEVE aplicar limite de requisições próprio ao endereço de recebimento.

**Fila de conversas e handoff**

- **FR-008**: Usuários autenticados DEVEM conseguir listar as conversas, filtrando por estado
  (em aberto, vinculada, arquivada), e ler o histórico completo de cada uma.
- **FR-009**: Usuários DEVEM conseguir transformar uma conversa em cliente novo, com a ficha
  pré-preenchida a partir dos dados da conversa e com origem registrada como WhatsApp.
- **FR-010**: Ao vincular uma conversa a um cliente — novo ou existente — o sistema DEVE
  transportar o histórico da conversa para as interações daquele cliente.
- **FR-011**: O sistema DEVE detectar que o telefone da conversa já pertence a um cliente
  cadastrado e sugerir o vínculo, mas NUNCA vincular ou criar cliente automaticamente: toda
  criação e todo vínculo exigem confirmação explícita de uma pessoa ou de um agente autenticado.
- **FR-012**: Usuários DEVEM conseguir arquivar e desarquivar uma conversa.
- **FR-013**: Uma conversa arquivada que receber mensagem nova DEVE voltar para a fila.

**Configuração do canal**

- **FR-014**: Administradores DEVEM conseguir ver, pela interface, qual provedor está em uso, qual
  número está conectado, o endereço de recebimento a cadastrar no provedor e se a credencial está
  presente no ambiente.
- **FR-015**: A credencial do provedor e o segredo do webhook NÃO DEVEM ser aceitos pela interface
  nem devolvidos por nenhuma consulta da API — vivem apenas no ambiente, e a interface enxerga só
  o estado "presente" ou "ausente".
- **FR-016**: O sistema DEVE oferecer um teste de conexão que informe se o canal está operante.
- **FR-017**: A configuração do canal DEVE ser restrita a administradores.

**Independência de fornecedor**

- **FR-018**: A lógica de negócio NÃO DEVE conhecer o fornecedor: todo provedor é acessado por um
  contrato único, e trocar de fornecedor NÃO DEVE exigir mudança fora da camada de integração.
- **FR-019**: O sistema DEVE converter o formato de cada fornecedor para um formato interno único
  antes de qualquer regra de negócio tocar a mensagem.

**Autenticação, auditoria e privacidade**

- **FR-020**: Todas as operações de conversa DEVEM exigir autenticação, inclusive leitura.
- **FR-021**: A autoria de cada criação DEVE ser derivada da credencial autenticada — sessão é
  pessoa, chave de API é IA — e nunca de um campo enviado por quem chama.
- **FR-022**: Agentes autenticados DEVEM ter as mesmas capacidades de conversa que a interface,
  respeitando a paridade entre os dois caminhos.
- **FR-023**: Exportar os dados de um cliente DEVE passar a incluir as conversas e mensagens
  vinculadas a ele; excluir um cliente DEVE tratar as conversas vinculadas sem deixar registro
  órfão e sem apagar o que não foi pedido.
- **FR-024**: O contrato público da API DEVE ser atualizado na mesma entrega que muda o
  comportamento.

### Key Entities

- **Conversa**: um fio de diálogo com um número de telefone. Guarda o provedor e a instância de
  origem, o telefone, o nome do perfil, o cliente vinculado (quando houver), o estado (em aberto,
  vinculada, arquivada), a situação de consentimento e quando foi a última mensagem.
- **Mensagem**: cada mensagem trocada dentro de uma conversa. Guarda o identificador do provedor,
  a direção, o tipo, o texto, a referência da mídia, o estado de entrega, quem enviou (pessoa, IA
  ou campanha) e o momento em que aconteceu.
- **Configuração de canal**: qual provedor está em uso, onde ele responde, qual instância e qual
  número estão conectados. A credencial do provedor e o segredo que valida as chamadas recebidas
  **não** fazem parte dos dados da aplicação: vivem no ambiente e são lidos de lá.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Uma mensagem enviada ao número conectado fica visível na tela Conversas em menos de
  10 segundos.
- **SC-002**: O mesmo evento entregue duas vezes pelo provedor resulta em exatamente uma mensagem
  registrada.
- **SC-003**: 100% das chamadas ao endereço de recebimento sem assinatura válida são recusadas e
  não gravam dado algum.
- **SC-004**: Transformar uma conversa em lead leva menos de 30 segundos e não exige redigitar
  telefone nem nome.
- **SC-005**: Nenhum cliente é criado sem confirmação explícita de uma pessoa ou de um agente
  autenticado — zero leads criados automaticamente pelo recebimento.
- **SC-006**: Trocar o provedor de mensagens não exige alteração fora da camada de integração,
  verificável por inspeção do conjunto de arquivos alterados.
- **SC-007**: A credencial do provedor não aparece em nenhuma resposta da API nem na interface
  depois de salva.
- **SC-008**: Um agente de IA autenticado consegue listar conversas e criar um lead a partir de
  uma delas, e a autoria aparece como IA no dashboard.

## Assumptions

- **Provedor inicial**: Evolution API como adaptador primário, conforme o roadmap. Z-API entra
  depois pelo mesmo contrato, sem mudar o restante do sistema.
- **Sem credencial real ainda**: o desenvolvimento e a verificação usam eventos simulados no
  formato do provedor. A conexão com uma instância real depende de contratação e será validada
  quando existir. [NEEDS CLARIFICATION: a Aline já tem instância de Evolution API ou Z-API?]
- **Mídia por referência**: o CRM guarda o endereço da mídia no provedor, sem baixar e armazenar
  arquivos — decisão MVP-First; download entra se e quando houver necessidade concreta.
- **Sem transcrição de áudio nesta fase**: transcrever é F2. Aqui o áudio é registrado como
  mensagem do tipo áudio.
- **Sem envio de mensagens nesta fase**: o canal de saída é F3. Esta fase só recebe.
- **Conversa de grupo fora de escopo**: o CRM é atendimento 1:1.
- **Consentimento nasce como desconhecido**: o campo existe desde já porque campanhas (F4)
  dependem dele, mas nesta fase ele não é preenchido nem usado para decidir nada.
- **Volume compatível com um consultor**: dezenas de conversas por dia, não milhares — o mesmo
  pressuposto de escala que o resto do sistema assume.
