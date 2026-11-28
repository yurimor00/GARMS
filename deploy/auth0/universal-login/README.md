# Página de login do Auth0 (Universal Login) com o design do GARMS

Personalização da página de login e registo do Auth0 para seguir os mockups do Figma
(«Digital Wardrobe – Phase 2 Mockups», episódio E4: login mobile e login desktop).
As cores, as fontes e os raios vêm das variáveis do Figma (`brand/primary`, `bg/app`, `ink/*`, `radius/sm`).

| Ficheiro | O que é |
| --- | --- |
| `template.liquid` | Page template: layout em duas colunas no desktop (painel da marca + formulário) e só o formulário no mobile |
| `theme.json` | Tema do Universal Login: cores, bordas, fontes, logótipo |
| `text-login.en.json`, `text-signup.en.json` | Textos dos ecrãs de login e de registo |
| `partials-signup.json` | Campo «Name» no ecrã de registo |
| `action-pre-user-registration.js` | Action que valida o «Name» e o guarda em `user_metadata.name` |

## Pré-requisitos

- **Custom domain no Auth0:** os page templates e os prompt partials só funcionam com um domínio próprio (ex.: `login.garms.pt`). Confirmar que o plano do tenant o permite (Branding → Custom Domains). O Auth0 pede um registo CNAME na Cloudflare: **combinar com o grupo antes de mexer no DNS**.
- **Login sem «identifier first»:** em Authentication → Authentication Profile, escolher «Identifier + Password» para o email e a password aparecerem no mesmo ecrã, como no Figma.
- **Política de password:** mínimo de 8 caracteres (Authentication → Database → Password Policy), para a dica «At least 8 characters» bater certo.
- **Auth0 CLI:** descarregar o `.zip` para Windows em [github.com/auth0/auth0-cli/releases](https://github.com/auth0/auth0-cli/releases), extrair o `auth0.exe` para uma pasta que esteja no PATH e confirmar com `auth0 --version`. O CLI trata do token da Management API: não é preciso gerar nem copiar tokens à mão.

## Aplicar

Correr os comandos no **Git Bash**, dentro desta pasta (`deploy/auth0/universal-login/`). No PowerShell 5.1, passar ficheiros a outro programa com `|` estraga os acentos.

**1. Login no tenant:** abre o browser para escolher o tenant do GARMS.

```bash
auth0 login --scopes "read:branding,create:branding,update:branding,read:prompts,update:prompts"
```

**2. Logótipo:** o `theme.json` usa `frontend/public/branding/garms-icone-app-1024.png` através do URL público do GitHub (`raw.githubusercontent.com`, funciona porque o repositório é público). Quando o frontend estiver online, pode passar a `https://garms.pt/branding/garms-icone-app-1024.png`.

**3. Tema:**

```bash
# Da primeira vez: criar
cat theme.json | auth0 api post branding/themes

# Nas vezes seguintes: atualizar (o "themeId" vem do primeiro comando)
auth0 api get branding/themes/default
cat theme.json | auth0 api patch branding/themes/<themeId>
```

**4. Textos:**

```bash
cat text-login.en.json  | auth0 api put prompts/login/custom-text/en
cat text-signup.en.json | auth0 api put prompts/signup/custom-text/en
```

**5. Page template** (exige custom domain): o Auth0 espera o HTML dentro de um JSON `{ "template": "..." }`, e o `node` faz essa conversão.

```bash
node -e "process.stdout.write(JSON.stringify({template: require('fs').readFileSync('template.liquid','utf8')}))" \
  | auth0 api put branding/templates/universal-login
```

**6. Campo «Name» no registo** (exige custom domain):

```bash
cat partials-signup.json | auth0 api put prompts/signup/partials
```

Depois, criar a Action em Actions → Library → Create Action → «Pre User Registration», colar `action-pre-user-registration.js`, fazer Deploy e arrastá-la para o fluxo «Pre User Registration».

A Action pós-login (claims `https://garms/*`) deve preencher `https://garms/name` com `event.user.user_metadata.name ?? event.user.name`. Assim, quem se regista por email fica com o nome que escreveu e quem entra com o Google fica com o nome do Google.

**7. Testar:** o dashboard já não tem o botão «Try». Abrir a página real no browser, com o `client_id` da aplicação «GARMS Web» (é público):

```
https://login.garms.pt/authorize?client_id=<AUTH0_SPA_CLIENT_ID>&response_type=code&redirect_uri=https%3A%2F%2Fgarms.pt&audience=https%3A%2F%2Fgarms.pt%2Fapi&scope=openid%20profile%20email&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256
```

- **Registo:** acrescentar `&screen_hint=signup` ao fim do URL.
- **Versão mobile:** estreitar a janela (menos de 960px).
- **Porquê `redirect_uri=https://garms.pt`:** com `localhost`, o Auth0 mostra sempre o ecrã de consentimento.
- **Depois do login:** o browser volta para `https://garms.pt/?code=...`. Enquanto não houver frontend, essa página dá erro, e é normal: o login funcionou.
- **Confirmar o nome:** depois de um registo, em User Management → Users, o utilizador deve ter `user_metadata.name`.

Em Branding → Universal Login, as opções «No-code customizations» e «Pro-code customizations» não são precisas. O editor no-code é o mesmo tema do `theme.json`, por isso guardar lá escreve por cima dele. O pro-code (ACUL) substitui o page template e os partials, por isso não se ativa.

**8. Frontend:** com o custom domain ativo, o `AUTH0_DOMAIN` do SPA passa a ser o domínio próprio (ex.: `login.garms.pt`), senão a página personalizada não aparece.

## Diferenças em relação ao Figma (limitações do Auth0)

Para registar no relatório da Fase 3:

- **Labels:** o Auth0 usa labels flutuantes dentro do campo; no Figma estão por cima do campo. Só o campo «Name», que é nosso, tem a label por cima.
- **Botão no fundo do ecrã (mobile):** no Figma, o «Sign in» fica colado ao fundo do ecrã; no Auth0 aparece logo a seguir aos campos.
- **Botão «voltar» no registo:** não existe; o link «I already have an account» faz esse papel.
- **Descrição do login:** o mobile e o desktop têm textos diferentes no Figma, mas o Auth0 só aceita um. Ficou o do mobile.
- **Login social:** o botão «Continue with Google» aparece por baixo do formulário, embora não esteja no mockup.
- **Ilustrações do painel:** os ícones das peças são SVG simplificados, desenhados à mão a partir do mockup.
