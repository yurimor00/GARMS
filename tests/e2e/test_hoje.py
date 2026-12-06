"""F5 Ecrã Hoje: meteorologia e sugestão do dia (SUG-01, SUG-02, SUG-03, SUG-08, SCRUM-115).

A página ainda mostra só o nome e os contadores (testados em test_autenticacao.py) e o ecrã «Em construção»
para o resto: estes testes são saltados até o SCRUM-115 entrar. Na API real precisam do /today (SCRUM-128) e da
Weather SAPI (SCRUM-125); a sugestão pode vir null se o Recommendation Service não existir (regra 7), e nesse
caso os testes da sugestão são saltados.
"""

import re

import pytest
from playwright.sync_api import Page, expect

from conftest import entrar_na_app, ir_para, modo_dados_falsos, saltar_se_em_construcao


def abrir_hoje(page: Page) -> Page:
    ir_para(page, "Hoje")
    expect(page.get_by_role("heading", level=1, name=re.compile(r"^Olá,"))).to_be_visible()
    saltar_se_em_construcao(page, "SCRUM-115 (F5)")
    return page


def botao_trocar(page: Page):
    return page.get_by_role("button", name="Trocar")


def exigir_sugestao(page: Page) -> None:
    if botao_trocar(page).count() == 0:
        pytest.skip("sem sugestão do dia (Recommendation Service indisponível ou peças insuficientes)")


def test_SUG01_meteorologia_de_hoje(pagina: Page):
    page = abrir_hoje(pagina)
    # Temperatura (ex.: «18°») ou o estado próprio «Meteorologia indisponível» (regra 7: /today responde 200)
    temperatura = page.get_by_text(re.compile(r"-?\d+\s?°"))
    indisponivel = page.get_by_text(re.compile("Meteorologia indisponível", re.I))
    expect(temperatura.first.or_(indisponivel.first)).to_be_visible()


def test_SUG01_sugestao_mostra_pecas_e_motivos(pagina: Page):
    page = abrir_hoje(pagina)
    exigir_sugestao(page)
    expect(page.get_by_role("button", name="Vestir isto")).to_be_visible()
    # Cada sugestão traz motivos legíveis (ex.: «Chuva prevista: peça impermeável»)
    expect(page.get_by_role("listitem").filter(has_text=re.compile(r"\w+")).first).to_be_visible()


def test_SUG02_trocar_mostra_outra_sugestao(pagina: Page):
    page = abrir_hoje(pagina)
    exigir_sugestao(page)
    antes = page.locator("main").inner_text()
    botao_trocar(page).click()
    expect(page.locator("main")).not_to_have_text(antes)


def test_SUG08_vestir_isto_regista_o_uso(pagina: Page):
    page = abrir_hoje(pagina)
    exigir_sugestao(page)
    page.get_by_role("button", name="Vestir isto").click()
    # Confirmação na página (a sugestão passa a «aceite» e cria um RegistoUso)
    expect(page.get_by_text(re.compile("registad|aceite|bom dia", re.I)).first).to_be_visible()


def test_SUG03_meteorologia_indisponivel_tem_ecra_proprio(pagina_vazia: Page):
    # Cenário dos dados falsos: /today com meteorologia = null e «Tentar de novo» a falhar
    entrar_na_app(pagina_vazia, "/wardrobe?cenario=sem-meteo")
    if not modo_dados_falsos(pagina_vazia):
        pytest.skip("só com dados falsos (cenário sem-meteo): na API real depende da Weather SAPI estar em baixo")
    page = abrir_hoje(pagina_vazia)
    expect(page.get_by_text(re.compile("Meteorologia indisponível", re.I)).first).to_be_visible()
    expect(page.get_by_role("button", name="Tentar de novo")).to_be_visible()
