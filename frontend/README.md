# Frontend (React)

App web do GARMS: responsiva e mobile-first, com uma só interface para mobile e desktop. O login é com o Auth0 (`@auth0/auth0-react`, Authorization Code Flow + PKCE) e a app fala só com a EAPI (`/api/v1`). Segue os mockups do Figma (TSA v4), com a interface em português de Portugal.

**Para contribuir:** ver o [CONTRIBUTING.md](../CONTRIBUTING.md), secções 2 e 4.

## Comandos (na raiz do repositório)

```powershell
npm run dev:frontend               # http://localhost:5173 (dados falsos por omissão)
npm test -w @garms/frontend        # testes (Vitest + Testing Library)
npm run lint -w @garms/frontend    # ESLint
npm run build -w @garms/frontend   # build de produção em frontend/dist
```

## Estrutura

```
src/
├── main.jsx             arranque: router → Auth0 → App
├── App.jsx              rotas (todas as páginas do MVP)          [partilhado]
├── config.js            valores públicos do .env (Auth0, dados falsos)
├── autenticacao/        Auth0Provider e ExigirSessao (todas as páginas pedem login, menos «/», que sem sessão é a página inicial)
├── api/                                                          [partilhado]
│   ├── cliente.js       fetch com token, 401 → repetir uma vez, formato Erro, X-Total-Count
│   ├── recursos.js      uma função por endpoint do contrato (WDB-01, OTF-03…)
│   ├── falsos/          as mesmas funções com dados em memória (VITE_DADOS_FALSOS=true)
│   ├── ContextoApi.jsx  useApi(): escolhe a API real ou a falsa
│   └── usePedido.js     hook: a carregar / erro / dados
├── componentes/         Layout, Botao, Cartao, CabecalhoPagina, estados   [partilhado]
├── estilo/              tokens.css (cores do GARMS), base.css             [partilhado]
└── paginas/<Pagina>/    uma pasta por página (Inicio, Hoje, GuardaRoupa, Peca, AdicionarPeca, Conjuntos, Perfil)
```

## Configuração

As variáveis vêm do `.env` da **raiz**. O `vite.config.js` só passa para o browser os valores públicos:

| Variável | Para quê |
| --- | --- |
| `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_SPA_CLIENT_ID` | Login com o Auth0 (aplicação «GARMS Web») |
| `VITE_DADOS_FALSOS` | `true`: dados falsos, sem backend. Por omissão é `true` em desenvolvimento e `false` no build |
| `EAPI_URL_DEV` | Para onde o Vite encaminha o `/api` em desenvolvimento (por omissão `http://localhost:3000`) |

Em produção, o frontend e a EAPI estão no mesmo domínio (`https://garms.pt`): o Traefik encaminha `/` para o nginx do frontend e `/api` e `/ws` para a EAPI. Em desenvolvimento, o proxy do Vite faz o mesmo. Por isso não há CORS.

## Imagem Docker

O `Dockerfile` faz o build com o Node e serve o resultado com o `nginx-unprivileged` (porta 8080, sem root). O `nginx.conf` trata das rotas do SPA, da cache dos assets, dos cabeçalhos de segurança e do `/health`. O build é feito a partir da raiz:

```powershell
docker build -f frontend/Dockerfile --build-arg AUTH0_SPA_CLIENT_ID=<clientId> -t garms-frontend .
```

Na CI, o `clientId` vem da variável do repositório `AUTH0_SPA_CLIENT_ID` (Settings → Secrets and variables → Actions → Variables). É obrigatório: se faltar, o build falha.
