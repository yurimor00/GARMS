"""F1 Guarda-roupa (SCRUM-111): grelha das peças, «Carregar mais» e tempo de carregamento (WDB-01, NFR-03).

Funciona com qualquer número de peças: com zero, verifica o estado vazio; os testes que precisam de peças
(ou de mais de uma página) são saltados se o utilizador de teste não as tiver.
"""

import re
import time

import pytest
from playwright.sync_api import Page, expect

from conftest import APP_URL, ir_para

TAMANHO_PAGINA = 12  # GuardaRoupa.jsx
LIMITE_NFR03_S = 2.0


def total_de_pecas(page: Page) -> int:
    """Número do subtítulo «N peças» do cabeçalho."""
    subtitulo = page.get_by_text(re.compile(r"^\d+ peças?$"))
    expect(subtitulo).to_be_visible()
    return int(subtitulo.inner_text().split()[0])


def cartoes(page: Page):
    """Cartões das peças (ligações para /pieces/{idPeca}, sem a de «Adicionar peça»)."""
    return page.locator("main a[href^='/pieces/']:not([href='/pieces/new'])")


def test_WDB01_guarda_roupa_mostra_pecas_ou_estado_vazio(pagina: Page):
    expect(pagina.get_by_role("heading", level=1, name="Guarda-roupa")).to_be_visible()
    total = total_de_pecas(pagina)
    if total == 0:
        expect(pagina.get_by_role("heading", name="Ainda não tens peças")).to_be_visible()
        expect(pagina.get_by_role("link", name="Adicionar a primeira peça")).to_be_visible()
    else:
        # Primeira página: no máximo 12 peças (paginação, NFR-03)
        expect(cartoes(pagina)).to_have_count(min(total, TAMANHO_PAGINA))


def test_WDB01_carregar_mais_junta_a_pagina_seguinte(pagina: Page):
    total = total_de_pecas(pagina)
    if total <= TAMANHO_PAGINA:
        pytest.skip(f"o utilizador de teste tem {total} peças: precisa de mais de {TAMANHO_PAGINA}")

    expect(pagina.get_by_text(f"A mostrar {TAMANHO_PAGINA} de {total} peças")).to_be_visible()
    pagina.get_by_role("button", name="Carregar mais").click()
    expect(cartoes(pagina)).to_have_count(min(total, 2 * TAMANHO_PAGINA))
    if total <= 2 * TAMANHO_PAGINA:
        expect(pagina.get_by_role("button", name="Carregar mais")).to_have_count(0)


def test_WDB03_cartao_abre_o_detalhe_da_peca(pagina: Page):
    if total_de_pecas(pagina) == 0:
        pytest.skip("o utilizador de teste não tem peças")
    primeiro = cartoes(pagina).first
    destino = primeiro.get_attribute("href")
    primeiro.click()
    expect(pagina).to_have_url(f"{APP_URL}{destino}")
    expect(pagina.get_by_role("heading", name="Página não encontrada")).to_have_count(0)


def test_ADD01_botao_adicionar_abre_o_formulario(pagina: Page):
    # No telemóvel é o botão flutuante «+», no desktop o do cabeçalho; os dois têm o nome «Adicionar peça»
    botao = pagina.get_by_role("link", name=re.compile(r"^Adicionar (a primeira )?peça$")).locator("visible=true").first
    botao.click()
    expect(pagina).to_have_url(f"{APP_URL}/pieces/new")
    expect(pagina.get_by_role("heading", level=1, name="Adicionar peça")).to_be_visible()


def test_NFR03_catalogo_carrega_em_menos_de_2s(pagina: Page):
    # Sai do guarda-roupa e volta pelo menu: mede do clique até à grelha (ou ao estado vazio) estar no ecrã
    ir_para(pagina, "Perfil")
    expect(pagina.get_by_role("heading", level=1, name="Perfil")).to_be_visible()

    inicio = time.perf_counter()
    ir_para(pagina, "Guarda-roupa")
    pronto = cartoes(pagina).first.or_(pagina.get_by_role("heading", name="Ainda não tens peças"))
    expect(pronto).to_be_visible(timeout=LIMITE_NFR03_S * 1000)
    duracao = time.perf_counter() - inicio
    assert duracao <= LIMITE_NFR03_S, f"o catálogo demorou {duracao:.2f} s (NFR-03: até {LIMITE_NFR03_S} s)"
