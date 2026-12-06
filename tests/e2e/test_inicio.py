"""F0 Página inicial pública e proteção das rotas (SCRUM-118, SCRUM-110). Sem sessão: não precisa de credenciais."""

import re

from playwright.sync_api import Page, expect

from conftest import APP_URL, AUTH0_DOMAIN

URL_AUTH0 = re.compile(rf"^https://{re.escape(AUTH0_DOMAIN)}/")


def test_F0_pagina_inicial_sem_sessao(page: Page):
    page.goto(APP_URL)
    expect(page.get_by_role("heading", level=1, name="O teu guarda-roupa, sempre contigo.")).to_be_visible()
    expect(page.get_by_role("button", name="Entrar")).to_be_visible()
    expect(page.get_by_role("button", name="Criar conta").first).to_be_visible()
    # Sem sessão não há menu da app
    expect(page.get_by_role("navigation", name="Navegação principal")).to_have_count(0)


def test_F0_entrar_abre_login_do_auth0(page: Page):
    page.goto(APP_URL)
    page.get_by_role("button", name="Entrar").click()
    expect(page).to_have_url(URL_AUTH0)
    expect(page.locator("#username")).to_be_visible()


def test_F0_criar_conta_abre_registo_do_auth0(page: Page):
    page.goto(APP_URL)
    page.get_by_role("button", name="Criar conta").first.click()
    # screen_hint=signup: o Universal Login abre no ecrã de registo (/u/signup)
    expect(page).to_have_url(re.compile(rf"^https://{re.escape(AUTH0_DOMAIN)}/u/signup"))


def test_ACC01_rota_privada_sem_sessao_pede_login(page: Page):
    page.goto(f"{APP_URL}/wardrobe")
    expect(page).to_have_url(URL_AUTH0)
    expect(page.locator("#username")).to_be_visible()
