"""Configuração comum dos testes E2E (pytest-playwright, no browser).

Os testes abrem a app React a correr (servidor do Vite, `npm run dev:frontend`, ou o frontend no cluster)
no endereço APP_URL (por omissão http://localhost:5173, a porta autorizada no Auth0).

Login: como o CLAUDE.md pede, é feito pela página do Auth0 (Universal Login) com o utilizador de teste 1
(TEST_USER1_EMAIL e TEST_USER1_PASSWORD). Faz-se UMA vez por execução e o estado (cookies do Auth0 e da app)
fica em tests/e2e/.auth/ (fora do Git). Sem as credenciais no terminal, os testes que precisam de sessão
são saltados.

A app guarda os tokens só em memória (FornecedorAuth0.jsx). Ao abrir uma página nova, a app volta ao
Auth0, que reconhece a sessão pelo cookie e devolve logo o utilizador, sem formulário (em localhost, só com
o ecrã de consentimento, que `esperar_app_pronta` aceita). Por isso:
  - os testes entram por uma rota privada (`entrar_na_app`) e depois navegam pelo menu, como uma pessoa;
  - abrir «/» numa página nova mostra a página inicial pública, mesmo com sessão (SCRUM-118).

Modos da app: os mesmos testes servem para a API real e para os dados falsos (VITE_DADOS_FALSOS=true,
o padrão do `npm run dev`). Os testes que só fazem sentido num dos modos usam `modo_dados_falsos`.
"""

import os
import re
from pathlib import Path

import pytest
from playwright.sync_api import Browser, BrowserContext, Error, Page, Playwright, expect

APP_URL = os.environ.get("APP_URL", "http://localhost:5173").rstrip("/")
AUTH0_DOMAIN = os.environ.get("AUTH0_DOMAIN", "login.garms.pt")
CREDENCIAIS_E2E = ("TEST_USER1_EMAIL", "TEST_USER1_PASSWORD")

PASTA_AUTH = Path(__file__).parent / ".auth"
ESTADO_SESSAO = PASTA_AUTH / "utilizador1.json"

# Páginas que ainda são o ecrã provisório «Em construção · SCRUM-NN» (componentes/EmConstrucao.jsx)
TEXTO_EM_CONSTRUCAO = re.compile(r"Em construção")

# Os pedidos ao Auth0 e o primeiro arranque do Vite podem demorar mais do que os 5 s por omissão
expect.set_options(timeout=15_000)


# ---------------------------------------------------------------- verificações de arranque


@pytest.fixture(scope="session", autouse=True)
def app_a_correr(playwright: Playwright) -> None:
    """Falha logo, com uma mensagem clara, se a app não estiver a correr em APP_URL.

    O pedido é feito pelo Playwright e não pelo urllib: a Cloudflare responde 403 ao urllib, por isso com o
    urllib os testes não corriam contra https://garms.pt.
    """
    contexto = playwright.request.new_context()
    try:
        resposta = contexto.get(APP_URL, timeout=10_000)
        problema = None if resposta.ok else f"HTTP {resposta.status}"
    except Error as erro:
        problema = str(erro).splitlines()[0]
    finally:
        contexto.dispose()
    if problema:
        pytest.exit(
            f"A app não responde em {APP_URL} ({problema}). Levantar o frontend com `npm run dev:frontend` "
            "(ou definir APP_URL) antes de correr os testes E2E.",
            returncode=1,
        )


@pytest.fixture(scope="session")
def credenciais() -> tuple[str, str]:
    """Email e password do utilizador de teste 1. Sem eles no ambiente, o teste é saltado."""
    em_falta = [nome for nome in CREDENCIAIS_E2E if not os.environ.get(nome)]
    if em_falta:
        pytest.skip(f"sem credenciais do utilizador de teste: {', '.join(em_falta)}")
    return os.environ["TEST_USER1_EMAIL"], os.environ["TEST_USER1_PASSWORD"]


@pytest.fixture(scope="session")
def browser_context_args(browser_context_args: dict) -> dict:
    """Português de Portugal, como os utilizadores da app (também muda a língua da página do Auth0)."""
    return {**browser_context_args, "locale": "pt-PT", "timezone_id": "Atlantic/Azores"}


# ---------------------------------------------------------------- login pelo Auth0


def preencher_login_auth0(page: Page, email: str, password: str) -> None:
    """Preenche o Universal Login do Auth0 (página já aberta) e espera pelo regresso à app.

    Serve para os dois formatos do Universal Login: email e password no mesmo ecrã, ou primeiro o email
    e só depois a password («identifier first»). Responde também ao ecrã de consentimento, que o Auth0
    mostra em todas as autorizações a partir de localhost.
    """
    expect(page).to_have_url(re.compile(rf"^https://{re.escape(AUTH0_DOMAIN)}/"))
    page.locator("#username").fill(email)
    password_input = page.locator("#password")
    continuar = page.locator('button[type="submit"][name="action"][value="default"]')
    if not password_input.is_visible():
        continuar.click()
    password_input.fill(password)
    continuar.click()

    aceitar = page.locator('button[name="action"][value="accept"]')
    erro_auth0 = page.locator("#error-element-password, #error-element-username, .ulp-input-error-message")
    # Só o padrão do endereço: o URL de regresso traz o código de autorização
    regresso = re.compile(rf"^{re.escape(APP_URL)}/")
    page.wait_for_url(
        lambda url: bool(regresso.match(url)) or aceitar.is_visible() or erro_auth0.first.is_visible(),
        timeout=20_000,
    )
    if erro_auth0.first.is_visible():
        # Não se mostra o email nem a password na mensagem do teste
        pytest.fail(f"o Auth0 recusou o login do utilizador de teste: {erro_auth0.first.inner_text()}")
    if aceitar.is_visible():
        aceitar.click()
    page.wait_for_url(regresso, timeout=20_000)


def esperar_app_pronta(page: Page) -> None:
    """Espera pela moldura da app (menu principal), sinal de que a sessão foi aceite.

    Com a app em localhost, o Auth0 mostra o ecrã de consentimento («Authorize App») em TODAS as
    autorizações, mesmo quando reconhece a sessão. Se aparecer, aceita-o e continua a esperar.
    """
    menu = page.get_by_role("navigation", name="Navegação principal")
    aceitar = page.locator('button[name="action"][value="accept"]')
    expect(menu.or_(aceitar)).to_be_visible()
    if aceitar.is_visible():
        aceitar.click()
    expect(menu).to_be_visible()


def entrar_na_app(page: Page, caminho: str = "/wardrobe") -> None:
    """Abre uma rota privada numa página com sessão. O Auth0 reconhece a sessão e volta sem formulário.

    Não usar «/»: numa página nova, a raiz mostra a página inicial pública (ver docstring do módulo).
    """
    assert caminho != "/", "entrar por uma rota privada (ex.: /wardrobe) e depois ir a «Hoje» pelo menu"
    page.goto(f"{APP_URL}{caminho}")
    esperar_app_pronta(page)
    expect(page).to_have_url(re.compile(rf"^{re.escape(APP_URL)}{re.escape(caminho.split('?')[0])}"))


def ir_para(page: Page, destino: str) -> None:
    """Navega pelo menu principal: «Hoje», «Guarda-roupa», «Conjuntos» ou «Perfil»."""
    page.get_by_role("navigation", name="Navegação principal").get_by_role("link", name=destino).click()


@pytest.fixture(scope="session")
def contexto_com_sessao(browser: Browser, browser_context_args: dict, credenciais: tuple[str, str]) -> BrowserContext:
    """Contexto do browser com a sessão do utilizador de teste 1, partilhado por todos os testes.

    O login pelo Auth0 é feito uma vez. Um só contexto (e não um storageState carregado em cada teste)
    porque o Auth0 renova o cookie de sessão a cada autorização: um storageState guardado só serve uma vez.
    Cada teste abre a sua página; os tokens e os dados falsos vivem na página, por isso os testes não
    partilham estado da app. No fim, o estado fica em tests/e2e/.auth/ (fora do Git), para depuração.
    """
    contexto = browser.new_context(**browser_context_args)
    page = contexto.new_page()
    page.goto(f"{APP_URL}/wardrobe")
    preencher_login_auth0(page, *credenciais)
    esperar_app_pronta(page)
    page.close()
    yield contexto
    PASTA_AUTH.mkdir(exist_ok=True)
    contexto.storage_state(path=ESTADO_SESSAO)
    contexto.close()


@pytest.fixture
def pagina_vazia(contexto_com_sessao: BrowserContext) -> Page:
    """Página com sessão, ainda em branco (o teste escolhe a rota com `entrar_na_app`)."""
    page = contexto_com_sessao.new_page()
    yield page
    page.close()


@pytest.fixture
def pagina(pagina_vazia: Page) -> Page:
    """Página com sessão, já dentro da app (no Guarda-roupa). Para começar noutra rota, usar `pagina_vazia`."""
    entrar_na_app(pagina_vazia)
    return pagina_vazia


# ---------------------------------------------------------------- utilitários dos testes


def modo_dados_falsos(page: Page) -> bool:
    """True se a app estiver com VITE_DADOS_FALSOS=true (o menu tem o aviso «Dados falsos», mesmo escondido)."""
    return page.get_by_text("Dados falsos", exact=True).count() > 0


def saltar_se_em_construcao(page: Page, ticket: str) -> None:
    """Salta o teste enquanto a página for o ecrã provisório «Em construção».

    Quando a página a sério entrar, o teste passa a correr sozinho. Se os rótulos forem outros, ajusta-se o
    teste, não a página: os textos seguem os mockups do Figma.
    """
    page.get_by_role("heading", level=1).first.wait_for()
    if page.get_by_text(TEXTO_EM_CONSTRUCAO).count() > 0:
        pytest.skip(f"a página ainda está em construção ({ticket})")
