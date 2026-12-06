"""Login pelo Auth0, ecrã Hoje com os dados da conta e logout (ACC-01, ACC-04, SCRUM-110).

O login e o logout usam um contexto próprio: o logout termina a sessão no Auth0 e não pode estragar a sessão
partilhada pelos outros testes.
"""

import re

import pytest
from playwright.sync_api import Browser, Page, expect

from conftest import APP_URL, AUTH0_DOMAIN, entrar_na_app, esperar_app_pronta, ir_para, preencher_login_auth0


@pytest.fixture
def pagina_sem_sessao(browser: Browser, browser_context_args: dict) -> Page:
    contexto = browser.new_context(**browser_context_args)
    yield contexto.new_page()
    contexto.close()


def test_ACC01_login_pelo_auth0_volta_a_pagina_pedida(pagina_sem_sessao: Page, credenciais):
    page = pagina_sem_sessao
    page.goto(f"{APP_URL}/outfits")
    preencher_login_auth0(page, *credenciais)
    esperar_app_pronta(page)
    # Depois do login, volta à página que se queria ver (appState.returnTo)
    expect(page).to_have_url(f"{APP_URL}/outfits")
    expect(page.get_by_role("heading", level=1, name="Conjuntos")).to_be_visible()


def test_ACC04_ecra_hoje_mostra_nome_e_contadores(pagina: Page):
    ir_para(pagina, "Hoje")
    expect(pagina).to_have_url(f"{APP_URL}/")
    expect(pagina.get_by_role("heading", level=1, name=re.compile(r"^Olá, \S+"))).to_be_visible()
    # Um número ou «—» (contadores = null se a Wardrobe PAPI falhar, contrato 2.0.3), nunca vazio
    for rotulo in ("peças", "conjuntos", "utilizações"):
        cartao = pagina.get_by_text(re.compile(rf"^(\d+|—)\s*{rotulo}$"))
        expect(cartao).to_be_visible()


def test_ACC04_perfil_mostra_email_da_conta(pagina: Page, credenciais):
    ir_para(pagina, "Perfil")
    expect(pagina.get_by_role("heading", level=1, name="Perfil")).to_be_visible()
    expect(pagina.get_by_text(credenciais[0], exact=True)).to_be_visible()


def test_SCRUM110_terminar_sessao(pagina_sem_sessao: Page, credenciais):
    page = pagina_sem_sessao
    page.goto(f"{APP_URL}/profile")
    preencher_login_auth0(page, *credenciais)
    esperar_app_pronta(page)

    page.get_by_role("button", name="Terminar sessão").click()
    # Volta à página inicial pública
    expect(page).to_have_url(f"{APP_URL}/")
    expect(page.get_by_role("button", name="Entrar")).to_be_visible()

    # A sessão do Auth0 também acabou: uma rota privada volta a pedir o login, com formulário
    page.goto(f"{APP_URL}/wardrobe")
    expect(page).to_have_url(re.compile(rf"^https://{re.escape(AUTH0_DOMAIN)}/"))
    expect(page.locator("#username")).to_be_visible()


def test_rota_inexistente_mostra_pagina_nao_encontrada(pagina_vazia: Page):
    entrar_na_app(pagina_vazia, "/rota-que-nao-existe")
    expect(pagina_vazia.get_by_role("heading", name="Página não encontrada")).to_be_visible()
    pagina_vazia.get_by_role("link", name="Voltar ao início").click()
    expect(pagina_vazia.get_by_role("heading", level=1, name=re.compile(r"^Olá,"))).to_be_visible()
