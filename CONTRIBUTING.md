# Como contribuir para o GARMS

Guia do Grupo 7 para trabalhar no repositório ao mesmo tempo sem pisar o trabalho dos outros.
Lê-o uma vez do início ao fim antes do primeiro PR.

## 1. Preparar o PC (uma vez)

1. **Ferramentas:** Node.js 24 LTS, Git e Docker Desktop (só para o backend). Para os testes de API, Python 3.13.
2. **Acesso:** pede ao Yuri o convite de colaborador no GitHub (`yurimor00/GARMS`) e aceita-o.
3. **Clonar e instalar** (na pasta onde guardas os projetos):

   ```powershell
   git clone https://github.com/yurimor00/GARMS.git
   cd GARMS
   npm install          # instala tudo: frontend e serviços (um só package-lock.json na raiz)
   ```

4. **Configuração (`.env`):** copia o `.env.example` da raiz para `.env`. Para o frontend bastam três valores do Auth0, que são públicos: `AUTH0_DOMAIN`, `AUTH0_AUDIENCE` e `AUTH0_SPA_CLIENT_ID`. Pede o `AUTH0_SPA_CLIENT_ID` ao Yuri. **O `.env` nunca vai para o Git** (já está no `.gitignore`); não o envies por canais públicos.

## 2. Correr o frontend

```powershell
npm run dev:frontend      # abre em http://localhost:5173 (tem de ser esta porta: é a autorizada no Auth0)
```

- **Login:** sem sessão, `/` mostra a página inicial pública, com «Entrar» e «Criar conta», que abrem o Auth0 (`login.garms.pt`). As outras páginas abrem logo o login. Podes criar uma conta tua no próprio Auth0.
- **Dados falsos:** por omissão, em desenvolvimento a app usa **dados falsos** (aviso «Dados falsos» na barra lateral) e não precisa do backend. Para usar a EAPI a correr no Docker, põe `VITE_DADOS_FALSOS=false` no `.env`.
- **Ver os estados vazios e de erro:** acrescenta `?cenario=` ao URL:

  | URL | O que acontece |
  | --- | --- |
  | `http://localhost:5173/wardrobe?cenario=vazio` | Sem peças, sem conjuntos, sem sugestão |
  | `http://localhost:5173/?cenario=erro` | Todos os pedidos falham (503) |
  | `http://localhost:5173/?cenario=sem-meteo` | Ecrã Hoje sem meteorologia |

### Correr o backend localmente (Docker)

Se precisares da EAPI, Account PAPI, User SAPI, MySQL, Redis e RabbitMQ no teu PC, preenche as passwords locais no `.env` (MySQL, Redis, RabbitMQ e `INTERNAL_API_KEY`; muda `MYSQL_PORT=3307` se a porta `3306` já estiver ocupada) e arranca o compose a partir da raiz:

```powershell
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build
docker compose --env-file .env -f deploy/docker-compose.yml ps
```

- O Cloudflare Tunnel (`--profile tunel`) e o Redis Insight (`--profile ferramentas`) ficam desligados por omissão e não são precisos em desenvolvimento normal.
- Para parar os containers: `docker compose --env-file .env -f deploy/docker-compose.yml down` (acrescenta `-v` só se quiseres apagar os dados locais e recomeçar do zero).

## 3. Fluxo de trabalho: um ticket = um branch = um PR

A `main` está protegida: **ninguém faz push direto**. Tudo entra por pull request (PR).

1. **Escolhe um ticket no Jira** e passa-o para «In Progress».
2. **Cria o branch a partir da `main` atualizada:**

   ```powershell
   git checkout main
   git pull
   git checkout -b SCRUM-111-catalogo      # SCRUM-<número>-<descrição-curta>
   ```

3. **Trabalha e faz commits pequenos**, sempre com o ticket no início da mensagem:

   ```powershell
   git add frontend/src/paginas/GuardaRoupa
   git commit -m "SCRUM-111: grelha do catálogo com estado vazio"
   ```

4. **Mantém o branch atualizado com a `main`**, pelo menos uma vez por dia e sempre antes de abrir o PR:

   ```powershell
   git pull origin main
   ```

   Se o Git disser que há um **conflito**, abre os ficheiros marcados, escolhe o que fica (o VS Code mostra os dois lados), e faz `git add` + `git commit`. Se o conflito for num ficheiro partilhado (secção 5), fala com o Yuri antes de resolver.

5. **Antes do PR, corre os testes e o lint** (na raiz):

   ```powershell
   npm run lint
   npm test
   ```

6. **Abre o PR** para a `main` (`git push -u origin <branch>` e depois «Compare & pull request» no GitHub). Preenche o modelo: ticket, o que muda, endpoints e checklist. Passa o ticket para «In Review».
7. **A CI corre sozinha** (testes, lint e build das imagens). Se falhar, corrige no mesmo branch: o PR atualiza-se.
8. **Revisão e merge:** o Yuri revê e aprova. **Quem faz o merge é o Yuri**; não carregues em «Merge» mesmo que o botão apareça. Depois do merge, o ticket passa a «Done» e o branch é apagado.

**PRs pequenos e frequentes** (1 a 2 dias de trabalho) dão muito menos conflitos do que um PR enorme no fim.

## 4. Fazer uma página do frontend

Cada página tem a sua pasta em `frontend/src/paginas/` e **as rotas já existem** no `App.jsx`. Trabalha só dentro da tua pasta:

| Tarefa | Pasta | Rota |
| --- | --- | --- |
| F1 Catálogo (SCRUM-111) e F7 Filtros (SCRUM-117) | `paginas/GuardaRoupa/` | `/wardrobe` |
| F2 Detalhe da peça (SCRUM-112) | `paginas/Peca/` | `/pieces/:idPeca` |
| F3 Adicionar peça (SCRUM-113) | `paginas/AdicionarPeca/` | `/pieces/new` |
| F4 Conjuntos (SCRUM-114) | `paginas/Conjuntos/` | `/outfits/*` (sub-rotas dentro da pasta) |
| F0 Página inicial pública (SCRUM-118) | `paginas/Inicio/` | `/`, só sem sessão |
| F5 Hoje (SCRUM-115) | `paginas/Hoje/` | `/`, com sessão |
| F6 Perfil (SCRUM-116) | `paginas/Perfil/` | `/profile` |

**O padrão de todas as páginas** (o `Hoje.jsx` já o segue, copia-o):

```jsx
import { useApi } from '../../api/ContextoApi.jsx';
import { usePedido } from '../../api/usePedido.js';
import { ACarregar, CabecalhoPagina, EstadoErro, EstadoVazio } from '../../componentes';

export function GuardaRoupa() {
  const api = useApi();
  const { dados, erro, aCarregar, recarregar } = usePedido(() => api.pecas.listar({ page: 1 }), []);

  if (aCarregar) return <ACarregar />;
  if (erro) return <EstadoErro erro={erro} aoTentarDeNovo={recarregar} />;
  if (!dados.items.length) return <EstadoVazio titulo="Ainda não tens peças" />;
  return <>{/* … a página … */}</>;
}
```

- **Dados:** usa **sempre** `useApi()`. Nunca chames `fetch` diretamente. As funções disponíveis estão em `frontend/src/api/recursos.js`, com o código do endpoint do contrato ao lado (ex.: `api.pecas.listar` = WDB-01). Os campos são os do contrato (`contracts/openapi.yaml`): `idPeca`, `corNome`, `miniaturaUrl`…
- **Erros de formulário (422):** o erro tem `erro.erroDoCampo('nome')` para mostrares a mensagem junto do campo.
- **Ações (guardar, eliminar):** chama a função e trata o erro com `try/catch`, por exemplo `await api.pecas.eliminar(id)`.
- **Estilos:** cria um `NomeDaPagina.module.css` na tua pasta e usa as variáveis de `src/estilo/tokens.css` (`var(--cor-primaria)`, `var(--espaco-4)`…). Nunca escrevas cores à mão. Mobile primeiro; o desktop é `@media (min-width: 900px)`.
- **Componentes partilhados** (`src/componentes/`): `Botao`, `Cartao`, `CabecalhoPagina`, `ACarregar`, `EstadoVazio`, `EstadoErro`. Se precisares de um componente que só a tua página usa, cria-o na tua pasta.
- **Texto:** a interface é em **português de Portugal** («Guardar», «Eliminar peça», «Tentar de novo»). O código e os comentários também. Os nomes das rotas são em inglês, como nos contratos.
- **Acessibilidade:** botões com texto (ou `aria-label`), imagens com `alt`, campos com `<label>`.
- **Testes:** pelo menos um ficheiro `frontend/test/<Pagina>.test.jsx`. O `test/App.test.jsx` mostra como abrir a app com o Auth0 simulado e os dados falsos.
- **Dados falsos:** se precisares de mais dados, acrescenta em `src/api/falsos/dados.js`. Se mudares uma função, a versão real (`recursos.js`) e a falsa (`falsos/index.js`) têm de ficar iguais; há um teste que o verifica.

### Definição de «feito» de uma página

- Segue o ecrã do Figma.
- Funciona com dados falsos, em mobile e em desktop.
- Tem os estados de carregamento, vazio e erro.
- Tem pelo menos um teste.
- `npm run lint` e `npm test` passam.
- PR aprovado pelo Yuri e com a CI verde.

## 5. Ficheiros partilhados

Estes ficheiros afetam toda a gente: **não os alteres no teu PR sem combinar antes com o Yuri** (ou pede-lhe a alteração). São os que dão conflitos.

| Ficheiro | Porquê |
| --- | --- |
| `frontend/src/App.jsx` | Rotas (já têm todas as páginas) |
| `frontend/src/componentes/*`, `frontend/src/estilo/*` | Usados por todas as páginas |
| `frontend/src/api/cliente.js`, `ContextoApi.jsx`, `usePedido.js` | Base da comunicação com a API |
| `package.json`, `package-lock.json` (raiz e `frontend/`) | Dependências: **nada de bibliotecas novas sem acordo do grupo** |
| `contracts/*.yaml` | Fonte de verdade da API |
| `.github/`, `deploy/`, `database/` | CI, infraestrutura e base de dados |

Os ficheiros falsos de cada recurso (`src/api/falsos/`) podem ser alterados por quem faz a página desse recurso, com cuidado: se duas pessoas precisarem do mesmo, combinem.

## 6. Backend (serviços Node)

Cada serviço vive em `services/<nome>/` e segue o modelo da User SAPI: `src/app.js`, `src/config.js`, um ficheiro de acesso aos dados, rotas e validação; testes em `test/`. Regras principais (ver o `CLAUDE.md` e os contratos):

- **Contratos:** implementar exatamente o que diz o contrato em `contracts/`. Se for preciso mudar, falar com o grupo e registar em `contracts/ALTERACOES.md`.
- **Erros:** sempre no formato `{ codigo, mensagem, campos? }`. Um recurso de outra pessoa responde **404**, nunca 403.
- **SQL:** queries sempre parametrizadas (`?`).
- **Testes:** com Vitest e, para os testes de API, pytest (ver `tests/README.md`).

## 7. Segredos

Nunca faças commit de `.env`, passwords, chaves do Supabase, `INTERNAL_API_KEY` ou `client_secret`. Se acontecer por engano, avisa logo o Yuri: a chave tem de ser trocada, porque o repositório é público.

## 8. Uso de IA

O enunciado obriga a declarar o uso de IA no relatório. Se usares uma ferramenta de IA (ChatGPT, Claude, Copilot…), anota no teu ticket do Jira, num comentário: **a ferramenta**, **para quê** (ex.: gerar o CSS da grelha, explicar um erro) e **o tipo de ajuda**. Continuas responsável por perceber e testar tudo o que entregas.
