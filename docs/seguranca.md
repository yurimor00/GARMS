# Segurança (NFR-01)

> **NFR-01:** as palavras-passe nunca são guardadas em texto simples e todas as comunicações
> cliente-servidor usam HTTPS.

Este documento descreve como o GARMS cumpre o NFR-01 e serve de base à secção de segurança do
relatório da Fase 3.

## 1. Palavras-passe

O GARMS **não recebe, não guarda e não processa palavras-passe**. A autenticação é delegada no
**Auth0** (fornecedor de identidade gerido), que guarda as palavras-passe com hash e sal.

| Aspeto | Como está feito | Onde |
|---|---|---|
| Registo e login | Página de login do Auth0 (Universal Login) em `login.garms.pt`. O frontend nunca vê a palavra-passe. | `deploy/auth0/universal-login/` |
| Base de dados | A tabela `Utilizador` não tem coluna de palavra-passe. Guarda só o `authSub` (identificador da conta no Auth0). | `database/migrations/V001__dw_principal.sql` |
| Política de palavra-passe | Mínimo de 8 caracteres, configurado no Auth0 (Authentication → Database → Password Policy). | `deploy/auth0/universal-login/README.md` |
| Pedidos à API | A EAPI só recebe **access tokens** (JWT) e valida-os: assinatura **RS256** com as chaves públicas (JWKS) do tenant, `iss` e `aud` corretos. Tokens HS256, expirados ou forjados são recusados com 401. | `services/eapi/src/auth.js` (`express-oauth2-jwt-bearer`) |

**Alteração ao SDD:** o desenho inicial previa as colunas `palavraPasseHash` (Utilizador) e
`tokenHash` (TokenRecuperacao). Com a adoção do Auth0 essas colunas deixaram de existir. O critério
original («testes que verificam o hash das palavras-passe») foi substituído pelos testes da validação
do access token (secção 4).

## 2. HTTPS entre o cliente e o servidor

```
Browser ──HTTPS──► Cloudflare ──Cloudflare Tunnel (encriptado)──► cloudflared ──HTTP──► Traefik ──► frontend / EAPI
                    (termina o TLS)                                 (dentro do cluster)
```

| Domínio | Serve | Certificado |
|---|---|---|
| `garms.pt` | App (frontend + `/api` + `/ws`) | Cloudflare |
| `dev.garms.pt` | Ambiente de desenvolvimento | Cloudflare |
| `login.garms.pt` | Login do Auth0 (custom domain) | Auth0 |

- O HTTPS público é terminado na **Cloudflare**.
- O tráfego da Cloudflare até ao cluster passa pelo **Cloudflare Tunnel**, uma ligação de saída e
  encriptada iniciada pelo `cloudflared`. Não há portas abertas no router.
  Configuração: `deploy/k8s/cloudflared.yaml`.
- Dentro do cluster (Traefik → serviços) o tráfego é HTTP, porque não sai da rede interna do
  Kubernetes. Por isso o Traefik não abre a porta 443 (`deploy/traefik/values.yaml`).
- O WebSocket `/ws` usa `wss://` pelo mesmo caminho.

## 3. TLS na ligação à base de dados

| Aspeto | Como está feito | Onde |
|---|---|---|
| Ligação dos serviços ao MySQL do Azure | TLS sempre ligado, com verificação do certificado do servidor (`rejectUnauthorized: true`). | `packages/common/src/mysql.js` |
| Utilizadores da BD | Criados com `REQUIRE SSL`: o MySQL recusa ligações sem TLS. | `database/users/utilizadores_servicos.sql` |
| Ambiente local (docker compose) | Também usa TLS, mas o certificado é autoassinado, por isso só se encripta (`MYSQL_SSL_VERIFICAR=false`). Este valor só é usado localmente. | `deploy/docker-compose.yml` |

## 4. Testes

| Tipo | Ficheiro | O que verifica |
|---|---|---|
| Unitários (Vitest) | `services/eapi/test/auth.test.js` | Token válido aceite; sem token → 401; token expirado → 401; token HS256 recusado; JWKS indisponível → 503 |
| API (pytest) | `tests/api/test_acc01_autenticacao.py` | Sem token → 401; rota inexistente sem token → 401 (não revela o que existe); cabeçalho `Authorization` inválido → 401; token forjado HS256 → 401; token real de um utilizador de teste passa |

Correm na CI (`.github/workflows/testes.yml`) em cada pull request.

## 5. Resumo dos critérios de aceitação

| Critério | Estado |
|---|---|
| Nenhuma palavra-passe é guardada pelo GARMS (só pelo Auth0) | Cumprido (secção 1) |
| Comunicações com a API pública por HTTPS/TLS e ligação à BD do Azure com TLS | Cumprido (secções 2 e 3) |
| Testes da validação do access token (unitários e de API) | Cumprido (secção 4) |
| Configuração do HTTPS e do TLS documentada | Este documento |