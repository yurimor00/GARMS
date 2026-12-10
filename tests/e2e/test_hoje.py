"""F5 Ecrã Hoje: meteorologia e conjuntos guardados (SUG-01, SUG-03, SCRUM-115).

Na API real precisam do /today (SCRUM-128) e da Weather SAPI (SCRUM-125). O Recommendation Service ficou fora
da entrega: o /today traz sempre sugestao = null e o ecrã não mostra sugestões, só os conjuntos guardados (#74).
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


def test_SUG01_meteorologia_de_hoje(pagina: Page):
    page = abrir_hoje(pagina)
    # Temperatura (ex.: «18°») ou o estado próprio «Meteorologia indisponível» (regra 7: /today responde 200)
    temperatura = page.get_by_text(re.compile(r"-?\d+\s?°"))
    indisponivel = page.get_by_text(re.compile("Meteorologia indisponível", re.I))
    expect(temperatura.first.or_(indisponivel.first)).to_be_visible()


def test_SUG01_mostra_conjuntos_sem_sugestao(pagina: Page):
    page = abrir_hoje(pagina)
    expect(page.get_by_role("heading", name="Os teus conjuntos")).to_be_visible()
    # Sem Recommendation Service não há cartão da sugestão (#74)
    expect(page.get_by_role("button", name="Vestir isto")).to_have_count(0)
    expect(page.get_by_role("button", name="Trocar")).to_have_count(0)


def test_SUG03_meteorologia_indisponivel_tem_ecra_proprio(pagina_vazia: Page):
    # Cenário dos dados falsos: /today com meteorologia = null e «Tentar de novo» a falhar
    entrar_na_app(pagina_vazia, "/wardrobe?cenario=sem-meteo")
    if not modo_dados_falsos(pagina_vazia):
        pytest.skip("só com dados falsos (cenário sem-meteo): na API real depende da Weather SAPI estar em baixo")
    page = abrir_hoje(pagina_vazia)
    expect(page.get_by_text(re.compile("Meteorologia indisponível", re.I)).first).to_be_visible()
    expect(page.get_by_role("button", name="Tentar de novo")).to_be_visible()
