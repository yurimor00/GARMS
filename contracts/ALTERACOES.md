# Contratos v2: Auth0, Redis e domínio

Mudam 4 dos 8 contratos (versão 1.0.0 → 2.0.0). `wardrobe-papi` e `planner-papi` passam a 1.0.1: só muda a descrição do cabeçalho `X-User-Id` (vem do `sub` do token do Auth0, não do JWT próprio). `wardrobe-sapi` e `recommendation-service` ficam iguais (1.0.0).

## openapi.yaml (EAPI)

- **Saem:** `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout` e `PUT /me/password`. Passam a ser feitos no Auth0.
- **Segurança:** `bearerAuth` (JWT próprio) é substituído por `auth0` (`openIdConnect`). O URL do tenant é um exemplo e tem de ser trocado pelo real.
- **Servidor:** `https://api.{dominio}/api/v1`, com a variável `dominio` (por omissão `garms.pt`).
- **`GET /me`:** passa a cobrir também o ACC-01 (cria a conta no primeiro pedido). Novo 409 `EMAIL_JA_REGISTADO`.
- **`PATCH /me`:** só altera o `nome`. Sai o 409.
- **`DELETE /me`:** já não tem corpo (sem password). Exige um login com menos de 5 minutos (401 `REAUTENTICACAO_NECESSARIA`). Novo 502 `AUTH_INDISPONIVEL`.
- **Schemas que saem:** `Registar`, `Entrar`, `RefreshToken`, `Sessao`, `MudarPassword`, `ConfirmarPassword`. `ContaAlterar` fica só com `nome`.
- **Descrição geral:** explica o fluxo OAuth, as claims da Action do Auth0 e o rate limiting com Redis.

## account-papi.yaml

- **Saem:** `/auth/*` e `/me/password`.
- **Novo `POST /accounts` (ACC-01):** obtém ou cria a conta a partir do `authSub`, do nome e do email do token. É idempotente: responde 200 ou 201, e 409 se o email já pertencer a outra conta.
- **`DELETE /me`:** apaga primeiro no Auth0 (Management API) e só depois na BD. Se o Auth0 falhar, responde 502 e não apaga nada.
- **`PATCH /me`:** só o `nome`.

## user-sapi.yaml

- **Saem:** `/users/{id}/credentials`, `/users/{id}/refresh-tokens`, `/refresh-tokens` e `/refresh-tokens/{id}`, e a tag «Credenciais e tokens».
- **`GET /users`:** procura por `?authSub=` (antes era por email).
- **`POST /users`:** recebe `authSub`, `nome` e `email` (sem `palavraPasseHash`).
- **`PATCH /users/{id}`:** só `nome` e `fotoPerfil`.
- **Schemas:** `UtilizadorRegisto` ganha `authSub`. Saem `UtilizadorComHash`, `Credenciais`, `TokenRenovacao` e `TokenRenovacaoCriar`.

## weather-sapi.yaml

- **Cache:** a cache da previsão, os locais seguidos e os alertIds vistos passam da memória para o Redis (partilhado pelas réplicas).
- **Novo `POST /jobs/refresh-forecasts`:** é chamado pelo CronJob do Kubernetes de 30 em 30 minutos e publica `weather.updated`.

## Fase 3: diferenças entre os contratos e a implementação

Registo do que a implementação acrescenta ou muda face aos contratos (para o relatório da Fase 3).
Os `.yaml` só mudam quando a diferença afetar quem chama a API.

### Comum a todos os serviços (`packages/common`)

- **Health checks:** todos os serviços expõem `GET /health/live` e `GET /health`, fora do `/api/v1` e sem autenticação.
  - **`/health/live`:** 200 enquanto o processo estiver vivo. É a `livenessProbe` do Kubernetes e não verifica dependências, para uma falha do Redis não reiniciar todos os serviços.
  - **`/health`:** 200 com `dependencias` (ex.: `{ redis: ok, rabbitmq: ok }`) ou 503 se alguma falhar. É a `readinessProbe`: a réplica sai do load balancer enquanto não estiver pronta.
  - **Porquê fora dos contratos:** são infraestrutura, não API de negócio. Não passam pelo Traefik (o Ingress só encaminha `/api` e `/ws`) e nos serviços internos ficam fora da `X-Internal-Api-Key`, porque as probes não a enviam.
- **Códigos de erro novos** (formato `Erro` igual; nenhum contrato os tinha):
  - **400 `PEDIDO_INVALIDO`:** corpo que não é JSON válido.
  - **413 `PEDIDO_DEMASIADO_GRANDE`:** corpo JSON acima de 1 MB. Os uploads de fotos continuam com o 413 `FICHEIRO_GRANDE` dos contratos.
  - **500 `ERRO_INTERNO`:** erro inesperado. A mensagem é genérica, e o detalhe e o stack só vão para o log, com o `correlationId`.
  - **404 `NAO_ENCONTRADO` em rotas que não existem:** o mesmo código dos contratos, com a mensagem «Rota não encontrada.», em vez da página HTML do Express.
- **Cabeçalho `X-Correlation-Id`:** todas as respostas o devolvem. Se o pedido trouxer um válido (até 100 caracteres, `[A-Za-z0-9._:-]`), é reutilizado; senão é criado um UUID. Serve para seguir um pedido nos logs de todos os serviços. Ainda não está declarado nos `.yaml`.

### openapi.yaml (EAPI) 2.0.1

- **Servidor da demo:** passa de `https://api.{dominio}/api/v1` para `https://{dominio}/api/v1` (ex.: `https://garms.pt/api/v1`). O frontend e a EAPI ficam no mesmo domínio e o Traefik encaminha `/` para o frontend e `/api` e `/ws` para a EAPI.
  - **Porquê:** a app e a API ficam na mesma origem, por isso o browser não precisa de CORS; há menos um hostname no DNS e no Cloudflare Tunnel; e o URL deixa de repetir «api» (`api.garms.pt/api/v1`). Os caminhos e o resto do contrato não mudam.
- **Audience do Auth0:** o identificador da API no Auth0 é `https://garms.pt/api`, o prefixo onde a EAPI responde, sem a versão (o audience tem de sobreviver a um `/v2`). O Auth0 não chama este URL: é só o valor que põe na claim `aud` e que a EAPI compara.
- **Tenant do Auth0:** o `openIdConnectUrl` do esquema de segurança `auth0` deixa de usar o tenant de exemplo (`garms.eu.auth0.com`) e passa a apontar para `https://login.garms.pt`, o custom domain do tenant real `dev-zy7sl46y8cdt7ess.eu.auth0.com` (região UE). O nome do tenant foi gerado pelo Auth0: o plano gratuito não deixou criar um segundo tenant com nome escolhido.
  - **Porquê o custom domain:** a página de login com o design do GARMS (page template e campo «Name» no registo, em `deploy/auth0/universal-login/`) só funciona com um domínio próprio. O login fica também num endereço da marca.
  - **Consequência:** os tokens trazem `iss` = `https://login.garms.pt/`, e é esse o issuer que a EAPI valida. A Management API não funciona pelo custom domain, por isso a Account PAPI usa o domínio original do tenant (`AUTH0_MGMT_DOMAIN`).

### EAPI: autenticação do `/api/v1` (ACC-01)

- **401 antes do 404:** sem token válido, qualquer caminho dentro do `/api/v1` responde 401 `NAO_AUTENTICADO`, mesmo os que não existem. Assim, quem não tem sessão não consegue descobrir que rotas existem. Com sessão, uma rota que não existe continua a dar 404 `NAO_ENCONTRADO`.
- **503 `SERVICO_INDISPONIVEL` em qualquer rota autenticada:** aparece quando a EAPI não consegue validar o token (o JWKS do Auth0 não responde) ou, no primeiro pedido de uma conta, quando a Account PAPI não responde (ACC-01). Antes, o contrato só previa 401 e 409 no `GET /me`.
  - **No `openapi.yaml` 2.0.2:** nova resposta reutilizável `ServicoIndisponivel`, referenciada nas 32 operações autenticadas que ainda não tinham 503. O webhook de alertas fica de fora, porque usa assinatura e não token.
  - **Operações que já tinham um 503 próprio:** `GET /today`, `POST /today/shuffle`, `GET /weather` e `GET /locations` mantêm a descrição que tinham (Recommendation Service ou meteorologia indisponível). Nestas, o 503 também pode vir da autenticação, com o código `SERVICO_INDISPONIVEL` em vez de `METEO_INDISPONIVEL`.
- **Nome por omissão no ACC-01:** se o token não trouxer `https://garms/name`, a EAPI usa a parte do email antes do `@` (o `nome` é obrigatório em `ContaResolver`) e corta-o aos 45 caracteres.
- **Cabeçalho `WWW-Authenticate`:** os 401 de token levam `WWW-Authenticate: Bearer …` (RFC 6750). Não está declarado nos `.yaml`.

### openapi.yaml (EAPI) 2.0.3: `GET /me` (SCRUM-107)

- **`Me.contadores` passa a aceitar `null`:** antes era um objeto `Contadores` obrigatório. Continua a vir sempre na resposta, mas é `null` quando a Wardrobe PAPI não responde em 2 s (ou responde fora do seu contrato).
  - **Porquê:** a regra 7 diz que a falha de um serviço não pode derrubar o resto da app. Os contadores são secundários (perfil e barra lateral), mas o `/me` é o primeiro pedido depois do login. Se a falha dos contadores desse 503, ninguém conseguia entrar na app. É o mesmo padrão que o contrato já usava no `GET /today` (`meteorologia = null`).
  - **Porquê `null` e não `0`:** `0` é um valor verdadeiro (um utilizador sem peças). Com `0`, a app não conseguia distinguir «não tenho peças» de «não foi possível contar». Com `null`, a app mostra «—».
  - **Durante o desenvolvimento:** enquanto a Wardrobe PAPI não existir, o `/me` responde sempre `contadores: null` e demora mais cerca de 2 s (o pedido a um serviço que ainda não existe só desiste no tempo limite). Desaparece quando a Wardrobe PAPI entrar no compose e no cluster.
- **Conta que já não existe:** se a Account PAPI responder 404 (o `sub` ainda estava em cache no Redis, mas a conta foi eliminada), a EAPI apaga a chave do Redis e responde 401 `NAO_AUTENTICADO`. O 401 já estava no contrato; a descrição do `GET /me` passa a dizer quando acontece.
- **Agregação em paralelo:** a conta e os contadores são pedidos ao mesmo tempo. Só muda a descrição.

### user-sapi.yaml 2.0.1 (SCRUM-105)

- **Novo 422 `VALIDACAO` em `GET /users` e `GET /users/{idUtilizador}`:** antes, estes dois endpoints só previam 200, 401 e 404.
  - **`GET /users`:** 422 se faltar o `authSub`, se estiver vazio ou se tiver mais de 255 caracteres (`campos: [{ campo: authSub, … }]`).
  - **`GET /users/{idUtilizador}`:** 422 se o id não for um inteiro maior ou igual a 1 (ex.: `abc`, `0`, `7.5`).
  - **Porquê 422 e não 404:** é um erro de quem chama, não um recurso que falta. Com um 404, um bug na Account PAPI (ex.: esquecer o `authSub`) seria lido como «a conta não existe» e levava a criar uma conta. O 422 já era a resposta de validação do `POST /users`, por isso o formato é o mesmo.
- **Validação do `POST /users`:** os espaços nas pontas do `authSub`, do `nome` e do `email` são tirados antes de validar e de guardar. Os campos que não estão em `UtilizadorCriar` são ignorados. O 422 lista todos os campos inválidos de uma vez.
- **409 `EMAIL_JA_REGISTADO`:** é o mesmo para o email e para o `authSub` repetidos, como o contrato já dizia. Quem distingue os dois casos é a Account PAPI, que volta a procurar pelo `authSub`.

### account-papi.yaml 2.0.1 (SCRUM-106)

- **Novo 503 `SERVICO_INDISPONIVEL` em todas as operações:** nova resposta reutilizável `ServicoIndisponivel`. Aparece quando a User SAPI não responde em 5 s, está desligada ou responde fora do seu contrato (ex.: 401 por chave interna errada, 500, ou 422 a dados que a Account PAPI já validou).
  - **Porquê em todas:** todas as operações da Account PAPI dependem da User SAPI. Antes, o contrato não dizia o que acontecia se ela falhasse.
  - **Porquê 503 e não 500 ou 502:** é o mesmo código que a EAPI já usa quando a Account PAPI não responde (`openapi.yaml` 2.0.2), por isso a falha chega à app com o mesmo significado: «tente daqui a pouco». O detalhe (que serviço, que estado, que operação) fica só no log, com o `correlationId`.
  - **`DELETE /me` mantém o 502 `AUTH_INDISPONIVEL`:** esse é só para o Auth0. O 503 é para a User SAPI.
- **Novo 422 `VALIDACAO` em `GET /accounts/{idUtilizador}`:** se o id não for um inteiro maior ou igual a 1 (ex.: `abc`, `0`, `7.5`). Pela mesma razão do 422 nos `GET` da User SAPI: um id inválido é um erro de quem chama, não uma conta que não existe.
- **Pedidos simultâneos no `POST /accounts`:** a descrição explica o que já estava implícito em «idempotente». Se o `POST /users` da User SAPI der 409, a Account PAPI volta a procurar pelo `authSub`: encontra → 200 (outro pedido criou a conta entretanto); não encontra → 409 (o email é de outra conta).
- **Sem mudanças nos schemas,** mas há dois pormenores da implementação:
  - **`Conta` não inclui o `authSub`:** ele fica só entre serviços, porque a app não precisa de o ver.
  - **`fotoPerfilUrl` vem sempre a `null` por agora:** o URL assinado é dado pela Wardrobe SAPI (regra 6), que ainda não existe. O schema já aceitava `null`.
- **Validação do `POST /accounts`:** igual à do `POST /users` da User SAPI. Os espaços nas pontas são tirados, os campos a mais são ignorados, e o 422 lista todos os campos inválidos de uma vez.

### wardrobe-sapi.yaml 1.0.1 (SCRUM-119: catálogo e peças)

- **Novo 422 `VALIDACAO` em `GET /pieces`, `GET /pieces/{idPeca}` e `GET /stats`:** antes, estes endpoints só previam 200, 401 e 404.
  - **`GET /pieces`:** 422 se faltar o `idUtilizador` ou se um filtro ou a paginação forem inválidos (ex.: `estacao` desconhecida, `size` acima de 100, `ids` que não são inteiros). O 422 lista todos os campos inválidos de uma vez.
  - **`GET /pieces/{idPeca}` e `GET /stats`:** 422 se o `idPeca` ou o `idUtilizador` não forem inteiros maiores ou iguais a 1.
  - **Porquê:** a mesma razão dos `GET` da User SAPI 2.0.1. É um erro de quem chama (a Wardrobe PAPI), não um recurso que falta: com um 404 ou uma lista vazia, um bug na PAPI seria lido como «o utilizador não tem peças».
- **`GET /pieces/{idPeca}` devolve também peças eliminadas,** com a `eliminadaData` preenchida. O contrato não o dizia.
  - **Porquê:** as peças eliminadas continuam no histórico e nos conjuntos (eliminação lógica), por isso quem os mostra tem de conseguir ler a peça. Quem decide se o utilizador a pode abrir é a Wardrobe PAPI. O `GET /pieces` continua a mostrar só as não eliminadas.
- **`PATCH /pieces/{idPeca}`:** a descrição passa a dizer o que a implementação faz:
  - `eliminadaData: null` volta a pôr a peça no catálogo;
  - as `etiquetasMeteo` enviadas substituem as anteriores (lista vazia tira todas);
  - uma `foto` nova volta a pôr `estadoFoto = pendente`, porque a miniatura antiga deixa de corresponder;
  - o 404 passa a ter também o código `FOTO_INVALIDA`, quando a foto nova não está na pasta do utilizador (como já acontecia no `POST /pieces`).
- **`POST /pieces` e `PATCH /pieces/{idPeca}`:** categoria, etiqueta ou utilizador inexistente dá 422 com o campo certo (`idCategoria`, `etiquetasMeteo` ou `idUtilizador`) e não grava nada (transação). O 422 já estava no contrato; muda só a descrição.
- **Sem mudanças nos schemas,** mas há pormenores da implementação:
  - **Ordem da lista:** as mais recentes primeiro (`dataCriado`, e depois `idPeca`). O contrato não dizia.
  - **Pesquisa `q`:** procura no `nome`, e `%` e `_` são procurados como texto (não como curingas do `LIKE`).
  - **Valores guardados já arrumados:** espaços nas pontas tirados, estações pela ordem do `SET` (primavera, verão, outono, inverno) e `corCodigo` em maiúsculas. Os campos que não estão no schema são ignorados.
  - **Fotos provisórias até ao SCRUM-120:** `fotoUrl` aponta para o domínio reservado `fotos.invalid` (nunca resolve) e `miniaturaUrl` vem a `null` (o schema já o permitia). A foto só é confirmada pela pasta (`pecas/{idUtilizador}/…`), ainda não no bucket.
- **Detalhe descoberto nos testes de integração:** o MySQL esconde o nome da chave estrangeira na mensagem de erro quando o utilizador da BD não tem permissões na tabela «pai» (o `garms_wardrobe_sapi` não tem acesso a `Utilizador`, por menor privilégio). Por isso a implementação confirma a categoria com um `SELECT` e deduz o campo pela instrução que falhou, nunca pela mensagem. Não muda o contrato, mas explica porque é que os testes unitários (com um MySQL falso) não chegam.

### wardrobe-papi.yaml 1.0.2 (SCRUM-121: peças, favoritos e resumo)

- **Novo 503 `SERVICO_INDISPONIVEL` em todas as operações:** nova resposta reutilizável `ServicoIndisponivel`. Aparece quando a Wardrobe SAPI não responde em 5 s, está desligada ou responde fora do seu contrato (ex.: 401 por chave interna errada, 500, ou 422 a dados que a PAPI já validou).
  - **Porquê:** todas as operações dependem da Wardrobe SAPI, e o contrato não dizia o que acontecia se ela falhasse. É o mesmo 503 da Account PAPI 2.0.1, por isso a EAPI trata as duas da mesma forma (no `GET /me`, os contadores ficam a `null`).
- **Novo 422 `VALIDACAO` em todas as operações:** passa a valer também para o `X-User-Id` em falta ou inválido (campo `X-User-Id`) e para os ids do caminho que não são inteiros maiores ou iguais a 1. As operações que já tinham 422 (corpo ou filtros inválidos) mantêm-no.
  - **Porquê 422 e não 401:** o `X-User-Id` é posto pela EAPI depois de validar o token; se faltar, é um erro de quem chama (a EAPI), não um utilizador sem sessão.
- **Peças eliminadas são «não encontradas» na PAPI:** `GET`, `PATCH`, `DELETE` e `PUT /favourite` de uma peça com `eliminadaData` respondem 404. Voltar a eliminar a mesma peça também dá 404.
  - **Porquê:** para o utilizador, uma peça eliminada já não existe. Na Wardrobe SAPI continua a existir (eliminação lógica), porque o histórico e os conjuntos precisam dela. Para isso a PAPI lê primeiro a peça (posse e `eliminadaData`) e só depois altera.
- **`PATCH /pieces/{idPeca}`:**
  - não aceita `favorita` nem `eliminadaData` (têm rotas próprias, `PUT /favourite` e `DELETE`); se o corpo só tiver esses campos, dá 422 (`campo: corpo`);
  - o 404 passa a incluir `FOTO_INVALIDA`, quando a foto nova não está na pasta do utilizador (vem da Wardrobe SAPI 1.0.1).
- **`POST /pieces` e `PATCH`:** «valida categoria e etiquetas no catálogo» passa a ser feito assim: a PAPI valida o formato e a Wardrobe SAPI confirma a existência (422 com `idCategoria` ou `etiquetasMeteo`), que a PAPI passa tal como vem. Poupa um pedido ao `/catalog` em cada escrita.
- **O dono vem sempre do `X-User-Id`:** um `idUtilizador` no corpo ou na consulta é ignorado.
- **Eventos** (formato da folha de endpoints, separador «Eventos e WebSocket»): envelope `{ eventId, type, version, occurredAt, correlationId, idUtilizador, data }`, mensagens persistentes, publisher confirms.
  - `wardrobe.piece.changed`: `data = { acao: criada | alterada | eliminada, peca: { idPeca, idCategoria, estacao[], corNome, etiquetasMeteo[] (ids), favorita } }`.
  - `wardrobe.favourite.changed`: `data = { tipo: peca, id, favorito }`.
  - **Se o RabbitMQ falhar, a escrita não falha:** a peça já está gravada, e responder erro levaria a app a repetir o pedido (peças duplicadas). A PAPI responde sucesso e regista um `error` no log com o `eventId` e o `correlationId`. O risco é o Recommendation Service perder esse aviso até ao próximo evento. A solução completa (padrão *outbox*) fica como melhoria futura no relatório.
  - **O `/health` não verifica o RabbitMQ nem a Wardrobe SAPI:** se verificasse, uma falha do broker tirava todas as réplicas da PAPI do ar, o contrário da decisão anterior.
- **Ainda por implementar:** `POST /photos` e o consumidor de `user.deleted` (apagar as fotos do bucket) passam para o SCRUM-120 (Supabase Storage); `GET /export` (PER-07) fica na história SCRUM-98; `/outfits` fica no SCRUM-123.

### Fotos no Supabase Storage (SCRUM-120): wardrobe-sapi.yaml 1.0.2, wardrobe-papi.yaml 1.0.3, openapi.yaml 2.0.4

- **A miniatura é gerada no upload, não depois:** o `POST /photos` da Wardrobe SAPI grava a foto e, ao lado, uma miniatura WebP de 400 px (`pecas/7/abc.jpg` → `pecas/7/abc_thumb.webp`). A peça criada (ADD-02), ou alterada com foto nova (WDB-04), fica logo com `estadoFoto = processada`. Antes, os contratos diziam que a peça nascia `pendente` e que a miniatura era uma tarefa à parte.
  - **Porquê:** não há uma tarefa em segundo plano para manter, e a lista mostra a miniatura logo a seguir a guardar. O custo é o upload demorar mais um pouco (o sharp reduz a imagem). O valor `pendente` continua no enum, para peças antigas.
- **A foto é gravada outra vez sem metadados:** sem EXIF (GPS), rodada pela orientação e com o lado maior até 2000 px (512 px nos avatares). Os links assinados valem 1 hora.
- **415 também sem ficheiro:** nas três camadas, um pedido sem o campo `ficheiro`, ou que não é `multipart/form-data`, responde 415 `FORMATO_INVALIDO`. O contrato da EAPI não tem 422 neste endpoint, e para quem envia é o mesmo problema (não veio uma imagem). O formato confirma-se pelos primeiros bytes, nunca pelo nome nem pelo `Content-Type` declarado.
- **Wardrobe SAPI, `POST /photos` e `DELETE /photos`:** ganham o 422 (`tipo` ou `idUtilizador` inválidos) e o 503 (Supabase em baixo, ou a SAPI sem `SUPABASE_URL`/`SUPABASE_SERVICE_KEY`). Sem as chaves, a SAPI arranca na mesma: as listas respondem com os links a `null` e o que precisa do bucket dá 503 (regra 7).
- **EAPI:** corta logo acima de 5 MB + 64 KB (folga do multipart) com 413 `FICHEIRO_GRANDE`, sem abrir o ficheiro; entre 5 MB e esse limite, quem corta é a Wardrobe PAPI, com o mesmo 413. Tempos limite próprios para o upload: 20 s na EAPI → PAPI e 15 s na PAPI → SAPI.
- **Limitação conhecida:** a limpeza das fotos não usadas em 24 h e o consumidor de `user.deleted` (que chama o `DELETE /photos`) ainda não existem. O contrato da EAPI passa a dizer que estão «por implementar»; o consumidor fica para o SCRUM-99.
- **Testes:** o docker compose e o CI usam o bucket `fotos-testes` (`SUPABASE_BUCKET_COMPOSE`), porque o MySQL deles tem números de utilizador diferentes dos do Azure. O cluster usa o `fotos`.

### Conta e preferências (SCRUM-124): openapi.yaml 2.0.5, account-papi.yaml 2.0.2

- **`openapi.yaml`, `PreferenciasVista.favoritos` passa a aceitar `null`:** continua a vir sempre na resposta do `GET /me/preferences`, mas é `null` quando a Wardrobe PAPI não responde em 2 s (ou responde fora do seu contrato).
  - **Porquê:** a regra 7, como nos `contadores` do `GET /me` (2.0.3). O resumo dos favoritos é secundário; se a falha dele desse 503, a página de preferências e o perfil não abriam.
  - **Porquê `null` e não `0`:** `0` é um valor verdadeiro (um utilizador sem favoritos).
- **`openapi.yaml`, só na implementação (sem mudar o `.yaml`):**
  - **Coordenadas fora da resposta:** a Account PAPI devolve `latitude` e `longitude`, mas o `GET /me/preferences` só devolve os campos da `PreferenciasVista` (o contrato já não os tinha). As coordenadas exatas ficam entre serviços (NFR-05).
  - **Conta que já não existe:** nas rotas `PATCH /me`, `GET/PUT /me/preferences` e `PUT /me/notifications`, um 404 da Account PAPI faz o mesmo que no `GET /me`: a EAPI apaga o `sub` do Redis e responde 401 `NAO_AUTENTICADO`. O 401 já estava no contrato.
- **`account-papi.yaml`, novo 404 `NAO_ENCONTRADO` em `PATCH /me`, `GET /me/preferences`, `PUT /me/preferences` e `PUT /me/notifications`:** quando a conta do `X-User-Id` já não existe (ex.: eliminada enquanto a EAPI ainda tinha o `sub → idUtilizador` em cache no Redis).
  - **Porquê:** é a verdade, e é o mesmo código que o `GET /accounts/{idUtilizador}` já usava. A alternativa era responder 503, mas a app mostraria «serviço indisponível», o que é falso.
- **`account-papi.yaml`, novo 422 `VALIDACAO` em `GET /me/preferences`:** sem `X-User-Id`, ou com um valor que não é um inteiro maior ou igual a 1. As outras rotas `/me` já tinham 422 (pelo corpo); passa a valer também para o cabeçalho, como na Wardrobe PAPI 1.0.2.
- **Evento `user.preferences.updated`:** publicado pela Account PAPI no `PUT /me/preferences`, com o envelope habitual e `data: { estilos, priorizarFavorito, evitarRepeticao, aprenderComUso }`. Se o RabbitMQ falhar, as preferências ficam gravadas na mesma (`publicarSemFalhar`). O `PUT /me/notifications` não publica evento: quem usa as notificações é a EAPI, que as lê do `GET /me/preferences`.
- **User SAPI (sem mudar o `.yaml`):** o `PUT /users/{id}/preferences` corre numa transação (`SELECT ... FOR UPDATE`, atualizar as opções, apagar e inserir os estilos). O `PATCH /users/{id}/preferences` arredonda a latitude e a longitude a 2 casas (NFR-05).

### Localização e meteorologia (SCRUM-126): openapi.yaml 2.0.6, account-papi.yaml 2.0.3

Decisão «Localização guardada no Try again e cidade com coordenadas».

- **`openapi.yaml`, `GET /weather` sem parâmetros usa a localização guardada:** a EAPI lê as preferências na Account PAPI e pede a previsão com as coordenadas guardadas ou, se não houver, com a cidade. Sem nenhuma, 422 `SEM_LOCALIZACAO`.
  - **Porquê:** o botão «Try again» chama o `/weather` sem parâmetros, e a app não conhece as coordenadas: desde o SCRUM-124 o `GET /me/preferences` não as devolve (NFR-05).
- **`openapi.yaml`, 422 `VALIDACAO` no `GET /weather`:** coordenadas fora do intervalo (ex.: latitude 91). O 422 da Weather SAPI passa para a app tal como vem. Antes, o contrato só tinha o exemplo `SEM_LOCALIZACAO`.
- **`account-papi.yaml`, novo 404 `NAO_ENCONTRADO` no `PUT /me/location`:** como nas outras rotas `/me` (2.0.2), quando a conta do `X-User-Id` já não existe. Na EAPI dá 401 `NAO_AUTENTICADO`, com o `sub` apagado do Redis.
- **Só na implementação (sem mudar o `.yaml`):**
  - **`PUT /me/location`:** com `localizacaoAtiva = true`, latitude e longitude obrigatórias; com `false`, a cidade é obrigatória e as coordenadas são opcionais (a app envia as do `GET /locations`). Latitude e longitude vão sempre juntas. É um PUT: o que não vem fica a `null`. As coordenadas são arredondadas a 2 casas na Account PAPI.
  - **Evento `user.location.updated`:** publicado pela Account PAPI, com `data: { localizacaoAtiva, cidade, latitude, longitude }` (já arredondadas) e `publicarSemFalhar`. A Weather SAPI passa a seguir o local; uma cidade sem coordenadas não é seguida (fica só um `debug` no log).
  - **Erros da Weather SAPI na EAPI:** qualquer resposta fora do contrato (Open-Meteo em baixo, sem resposta em 10 s) dá 503 `METEO_INDISPONIVEL`, o código que a app usa para o ecrã «Weather unavailable».

### Foto de perfil (SCRUM-116): wardrobe-sapi.yaml 1.0.3, account-papi.yaml 2.0.4

- **`wardrobe-sapi.yaml`, novo `GET /photos/link?idUtilizador=&foto=`:** devolve `{ url }`, o link assinado (1 hora) da foto de perfil guardada em `Utilizador.fotoPerfil`. Só aceita caminhos da pasta `avatares/{idUtilizador}/` do próprio utilizador (senão 404 `FOTO_INVALIDA`). Sem Supabase configurado responde `{ url: null }`.
  - **Porquê:** a `Conta` tem `fotoPerfilUrl`, mas a BD só guarda o caminho e só a Wardrobe SAPI pode assinar links (regra 6). Sem este endpoint, a foto desaparecia do perfil depois de recarregar a página.
- **`account-papi.yaml`, `PUT /me/avatar` com 404 `NAO_ENCONTRADO` e 422 `VALIDACAO`:** como nas outras rotas `/me` (2.0.2): conta que já não existe, e `X-User-Id` em falta ou inválido. A conta confirma-se antes de gravar a foto, para não ficarem fotos de contas apagadas no bucket.
- **`account-papi.yaml`, `fotoPerfilUrl` na `Conta`:** passa a vir preenchido quando há foto (pedido à Wardrobe SAPI). Se a Wardrobe SAPI não responder em 3 s, vem `null` e a conta aparece na mesma (regra 7, como os `contadores` do `GET /me`).
- **Só na implementação (sem mudar o `openapi.yaml`):** a EAPI reencaminha o multipart do `PUT /me/avatar` tal como veio (como no `POST /photos` das peças); um 404 da Account PAPI dá 401 `NAO_AUTENTICADO`, com o `sub` apagado do Redis. A foto anterior fica no bucket até a conta ser eliminada (o `DELETE /photos` apaga a pasta toda).
- **Configuração:** a Account PAPI passa a usar `WARDROBE_SAPI_URL` (opcional: sem ela, `PUT /me/avatar` responde 503 e as contas vêm sem foto). No Kubernetes já chega pelo ConfigMap `garms-config`; no `docker-compose.yml` falta acrescentá-la ao serviço `account-papi`.

### Alertas meteorológicos (SCRUM-103): openapi.yaml 2.0.7, weather-sapi.yaml 2.0.1

Decisões «Weather SAPI traduz o alerta do Tomorrow.io», «Falhas e detalhes dos alertas» e «alertId estável e chave de repetidos separada».

- **`openapi.yaml`, assinatura do webhook corrigida:** `X-Signature: t={timestamp},sig={HMAC-SHA256(segredo, timestamp)}`. A EAPI recusa timestamps a mais de 5 minutos e compara em tempo constante.
  - **Porquê:** o contrato dizia «HMAC do corpo», mas o Tomorrow.io (o fornecedor escolhido) só assina o timestamp.
- **`openapi.yaml`, `AlertaWebhook` passa a ser o corpo do Tomorrow.io** (`data.alert`, `data.locations`, `data.notification`, `data.event`). A EAPI continua a não o interpretar: só o reencaminha.
  - **Porquê:** o corpo real não traz `alertId` nem `eventType`, como dizia o contrato da Fase 2.
- **`openapi.yaml`, novo 503 `WEBHOOK_INDISPONIVEL`:** sem `WEATHER_ALERT_WEBHOOK_SECRET` configurado. Distingue «mal configurado» de «assinatura errada» (401).
- **`weather-sapi.yaml`, `AlertaRegistar` passa a receber o corpo do Tomorrow.io em bruto:** a Weather SAPI é o adaptador dos fornecedores de meteorologia e faz a tradução. Sai o `severity` obrigatório (o Tomorrow.io não o manda), e saem o `locationKey`, o `startsAt` e o `endsAt` do pedido.
  - O id do local do Tomorrow.io passa a `locationKey` pela configuração `TOMORROW_LOCAIS` (ex.: `garms-ponta-delgada=37.74,-25.67`).
  - O `alertId` é o `alert.id` do Tomorrow.io, igual em todas as fases (PRIOR, START, END, PUBLISH), para a app ligar o fim ao início do mesmo alerta. A chave de repetidos (24 h no Redis) é `alert.id` + início (ou fim) + fase + local, e não sai da Weather SAPI.
- **`weather-sapi.yaml`, novo estado `local_desconhecido` no `AlertaAceite`:** alerta de um local que não está em `TOMORROW_LOCAIS`; responde 202 (o fornecedor não repete) e fica um `warn` no log.
- **`weather-sapi.yaml`, novo 503 `SERVICO_INDISPONIVEL` no `POST /alerts`:** o RabbitMQ não aceitou o evento. O alerta não fica marcado como recebido.
- **`weather-sapi.yaml`, evento `weather.alert` descrito:** `idUtilizador: null` e `data: { alertId, locationKey, fase, titulo, descricao, inicio, fim }`.
- **`weather-sapi.yaml`, sai «regista-o no fornecedor de alertas»** do `user.location.updated`: o plano gratuito do Tomorrow.io só tem um local, fixo por configuração.
- **Só na implementação:** se o Redis falhar, a Weather SAPI publica o alerta na mesma (um aviso repetido é melhor do que um perdido). Se a Weather SAPI falhar depois do 202 da EAPI, o alerta perde-se e fica um `error` no log (limitação declarada).

### Ecrã Hoje (SCRUM-128): openapi.yaml 2.0.8

Decisão «Today sem Recommendation Service».

- **`GET /today` responde 200 quando o Recommendation Service falha ou não existe, com `sugestao: null`:** sai o 503 próprio («Recommendation Service indisponível»). Fica o 503 `SERVICO_INDISPONIVEL` reutilizável, que vem da autenticação.
  - **Porquê:** a regra 7 diz que a falha de um serviço não derruba o resto. É o mesmo padrão de `meteorologia = null` no próprio `/today` e de `contadores = null` no `/me` (2.0.3). O grupo decidiu deixar o Recommendation Service fora da entrega, por isso `sugestao` é sempre `null`.
- **`GET /today`, o tempo vem diretamente da Weather SAPI**, e não através do Recommendation Service. A linha «Fluxo» foi reescrita.
  - **Porquê:** assim o tempo e a sugestão falham de forma independente. É uma leitura sem regras de negócio, por isso a regra 2 deixa a EAPI ir diretamente à SAPI, como no `GET /weather`.
- **`GET /today`, 422 igual ao do `GET /weather`:** `SEM_LOCALIZACAO` (sem parâmetros e nada guardado, ou cidade não encontrada) e `VALIDACAO` (coordenadas fora do intervalo). A localização resolve-se pela mesma ordem: parâmetros → coordenadas guardadas → cidade guardada.
- **Só na implementação:** `proximosEventos` é sempre `[]`, porque a Planner PAPI não existe. Uma falha da Weather SAPI (sem resposta em 10 s ou 503 `METEO_INDISPONIVEL`) dá `meteorologia: null`; um 422 passa para a app.

### Registar o conjunto usado (SCRUM-33, HIS-01): openapi.yaml 2.0.9, wardrobe-papi.yaml 1.0.4, wardrobe-sapi.yaml 1.0.4

- **Decisão:** o contrato punha o histórico na Planner PAPI, que não existe. Para não criar um serviço novo (Dockerfile, compose, Kubernetes) antes do congelamento do código, o histórico fica na **Wardrobe PAPI**, que já fala com a Wardrobe SAPI, onde estão `RegistoUso` e `RegistoUsoPeca`. Os caminhos públicos (`/wear-logs`) e as respostas da EAPI não mudam.
- **openapi.yaml:** só muda o «Fluxo» do `POST /wear-logs`: EAPI → Wardrobe PAPI → Wardrobe SAPI. Quando a data é hoje, é a EAPI que obtém o tempo (localização guardada → Weather SAPI, como no `GET /today`) e o envia; se falhar, o registo faz-se sem tempo.
- **wardrobe-papi.yaml:** novo `POST /wear-logs` (`idConjunto`, `dataUso` opcional e não futura, `condicaoMeteo` e `temperatura` opcionais) → 201 `{ idRegistoUso }`, 404, 422, 503. Publica `planner.outfit.worn`.
- **wardrobe-sapi.yaml:** o `POST /wear-logs` passa a receber `idConjunto` (obrigatório) e a copiar o nome e as peças não eliminadas do conjunto na mesma transação; deixa de receber `nomeConjunto` e `pecas`. Novo 404 se o conjunto não for do utilizador.

### Consultar o histórico (SCRUM-34, HIS-02): openapi.yaml 2.0.10, wardrobe-papi.yaml 1.0.5, wardrobe-sapi.yaml 1.0.5

- **openapi.yaml:** o «Fluxo» do `GET /wear-logs` passa a EAPI → Wardrobe PAPI → Wardrobe SAPI (mesma decisão da SCRUM-33). Fica escrito que a ordem é do dia mais recente para o mais antigo e que a semana por omissão vai de segunda a domingo.
- **wardrobe-papi.yaml:** novo `GET /wear-logs?from&to` → 200 `RegistoUso[]`, 422 (data inválida, `from` depois de `to`, mais de 92 dias), 503. Sem `from` nem `to`, a semana atual em UTC; só com um deles, os 7 dias que começam ou acabam nessa data.
- **wardrobe-sapi.yaml:** no `GET /wear-logs`, `from` e `to` passam a obrigatórios (as regras do período são da Wardrobe PAPI).
- **Por fazer:** HIS-03 (estatísticas) e HIS-04 (anular um registo).

### Só cidades com alertas (SCRUM-103, SUG-04 e SUG-05): openapi.yaml 2.0.11, account-papi.yaml 2.0.4, weather-sapi.yaml 2.0.2

Decisão «Só cidades com alertas».

- **Porquê:** os alertas vêm do webhook do Tomorrow.io, e o plano gratuito só tem um local (Ponta Delgada). Até aqui podia escolher-se qualquer cidade: a meteorologia funcionava, mas os alertas nunca chegavam. Uma cidade escrita à mão ficava sem coordenadas e um GPS raramente coincidia com o local do alerta (comparação exata a 2 casas). O grupo decidiu que só se pode escolher uma cidade com alertas.
- **weather-sapi.yaml:**
  - **`GET /geocoding`:** procura só nas cidades com alertas (`TOMORROW_LOCAIS`, que passa a ter o nome e o país: `id=lat,lon|Cidade|País`) e já não chama o Open-Meteo. Sai o 503.
  - **Novo `GET /locations/nearest?latitude&longitude`:** a cidade com alertas mais próxima até 30 km (200 `Cidade`), 404 `NAO_ENCONTRADO` mais longe, 422 `VALIDACAO`. Só a Account PAPI o usa.
- **account-papi.yaml e openapi.yaml, `PUT /me/location`:**
  - **Coordenadas obrigatórias:** `latitude` e `longitude` passam a ser sempre obrigatórias (a cidade escrita à mão, sem coordenadas, deixa de ser aceite).
  - **O que se grava:** a cidade devolvida pelo `GET /locations/nearest`, com o nome e as coordenadas do local do alerta (a `cidade` enviada é ignorada). Com o GPS, `localizacaoAtiva` continua `true`.
  - **Fora de cobertura:** 422 `VALIDACAO` com `campos: [{ campo: 'latitude', erro: 'fora das zonas com alertas' }]`.
  - **Weather SAPI em baixo:** 503 sem gravar (o 503 já existia).
- **openapi.yaml, `GET /locations`:** só a descrição muda (só cidades com alertas). O esquema `Cidade` fica igual.
- **Só na implementação:** as localizações já gravadas fora da lista ficam até a pessoa as mudar; o `/weather` e o `/today` continuam a funcionar com elas.

### Estatísticas de utilização (SCRUM-35, HIS-03): openapi.yaml 2.0.12, wardrobe-papi.yaml 1.0.6, wardrobe-sapi.yaml 1.0.6

- **openapi.yaml:** o «Fluxo» do `GET /wear-logs/stats` passa a EAPI → Wardrobe PAPI → Wardrobe SAPI (mesma decisão da SCRUM-33). Fica escrito que cada lista tem até 5 peças, que uma peça nunca aparece nas duas e que `menosUsadas` inclui as peças nunca usadas no período (`vezes = 0`).
- **wardrobe-papi.yaml:** novo `GET /wear-logs/stats?periodo` (`30d` por omissão, ou `90d`) → 200 `Estatisticas`, 422, 503. Entram os schemas `Estatisticas`, `UsoPeca` e `PecaSugerida` (iguais aos do `openapi.yaml`).
- **wardrobe-sapi.yaml:** o `GET /wear-logs/aggregates` passa a ser usado pela Wardrobe PAPI e fica descrito como conta e escolhe as peças; novo 422 (idUtilizador ou `from` inválidos).
- **Por fazer:** o filtro `idPeca` (WDB-03, número de usos no detalhe da peça, que já vem do `GET /pieces/{idPeca}`) e HIS-04 (anular um registo).

### Alertas ativos ao ligar (SCRUM-103, SUG-06): openapi.yaml 2.0.13, weather-sapi.yaml 2.0.3

Decisão «Alertas ativos guardados no Redis».

- **Porquê:** o alerta não ficava guardado em lado nenhum. Quem recarregasse a página ou abrisse a app depois de o alerta chegar não via a faixa, mesmo com o alerta ainda a decorrer.
- **weather-sapi.yaml:**
  - **`POST /alerts`:** guarda o alerta como ativo no local até à hora do `fim` (sem `fim`, 24 h); o END apaga-o.
  - **Novo `GET /alerts/active?latitude&longitude`:** os alertas ativos do local (200 lista de `AlertaAtivo`, vazia se não houver), 422 `VALIDACAO`, 503 se o Redis falhar. Só a EAPI o usa.
- **openapi.yaml:** só a descrição do `/ws` muda. Ao ligar, quem tem notificações ativas e localização recebe logo um `weather:alert` por cada alerta ainda ativo.
- **Falhas:** se a Account PAPI ou a Weather SAPI falharem ao ligar, a ligação continua, só sem os alertas antigos.

### Anular um registo do histórico (HIS-04): fora desta entrega

Decisão «Histórico sem anular registos».

- **O que fica por implementar:** o `DELETE /wear-logs/{idRegistoUso}` (HIS-04) continua no `openapi.yaml` e no `wardrobe-sapi.yaml`, mas não existe na EAPI, na Wardrobe PAPI nem na Wardrobe SAPI, e o histórico da app não tem o botão «Anular». O evento `planner.wearlog.deleted` também não é publicado. O filtro `idPeca` do `GET /wear-logs` (WDB-03) fica igualmente por fazer.
- **Porquê:** o HIS-04 serve só para corrigir enganos (conjunto ou dia errado), não para limpar o histórico. O volume não é um problema: cerca de um registo por dia por utilizador, o `GET /wear-logs` lê no máximo 92 dias pelo índice `ix_registo_data (idUtilizador, dataUso)` e as estatísticas só olham para 30 ou 90 dias. Implementá-lo na véspera da entrega mexia em três serviços e no frontend para um caso raro.
- **Consequência:** um registo feito por engano fica no histórico e conta nas estatísticas (HIS-03). A BD não impede dois registos no mesmo dia.
- **Melhoria futura:** implementar o HIS-04 como está no contrato (EAPI → Wardrobe PAPI → Wardrobe SAPI, 204, posse com 404) e avisar quando já existe um registo nesse dia.

## Fora dos contratos (por atualizar)

- **`dw_schemas.mwb`:**
  - sai a tabela `TokenRenovacao` e a coluna `Utilizador.palavraPasseHash`
  - entra a coluna `Utilizador.authSub VARCHAR(255) UNIQUE NOT NULL`
  - o `email` continua `UNIQUE`
- **«Explicação da BD»:** dicionário de dados e tabela de FKs (`TokenRenovacao`).
- **Folha de endpoints (Google Sheets):** linhas ACC-01 a ACC-03, PER-03, PER-08 e PER-09.