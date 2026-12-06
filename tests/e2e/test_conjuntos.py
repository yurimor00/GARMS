"""F4 Conjuntos: criar um conjunto com 2 ou mais peças (OTF-01, OTF-03, SCRUM-114).

A página ainda é o ecrã «Em construção»: estes testes são saltados até o SCRUM-114 entrar. Na API real precisam
do /outfits nas três camadas (SCRUM-123) e de pelo menos 2 peças no utilizador de teste. Cada execução cria um
conjunto «E2E …».
"""

import re
import uuid

import pytest
from playwright.sync_api import Page, expect

from conftest import APP_URL, ir_para, saltar_se_em_construcao


@pytest.fixture
def conjuntos(pagina: Page) -> Page:
    ir_para(pagina, "Conjuntos")
    expect(pagina.get_by_role("heading", level=1, name="Conjuntos")).to_be_visible()
    saltar_se_em_construcao(pagina, "SCRUM-114 (F4)")
    return pagina


def abrir_novo_conjunto(page: Page) -> None:
    page.get_by_role("link", name=re.compile(r"^(Criar|Novo) (o primeiro )?conjunto$")).or_(
        page.get_by_role("button", name=re.compile(r"^(Criar|Novo) (o primeiro )?conjunto$"))
    ).locator("visible=true").first.click()
    expect(page).to_have_url(f"{APP_URL}/outfits/new")


def pecas_para_escolher(page: Page):
    """Peças do formulário (caixas de seleção, uma por peça)."""
    return page.get_by_role("checkbox")


def test_OTF01_lista_de_conjuntos_ou_estado_vazio(conjuntos: Page):
    lista = conjuntos.locator("main a[href^='/outfits/']:not([href='/outfits/new'])")
    vazio = conjuntos.get_by_role("heading", name=re.compile("Ainda não tens conjuntos"))
    expect(lista.first.or_(vazio)).to_be_visible()


def test_OTF03_criar_conjunto_com_duas_pecas(conjuntos: Page):
    page = conjuntos
    nome = f"E2E {uuid.uuid4().hex[:6]}"
    abrir_novo_conjunto(page)

    pecas = pecas_para_escolher(page)
    pecas.first.wait_for()
    if pecas.count() < 2:
        pytest.skip("o utilizador de teste precisa de pelo menos 2 peças")

    page.get_by_label("Nome").fill(nome)
    pecas.nth(0).check()
    pecas.nth(1).check()
    page.get_by_role("button", name=re.compile("^(Guardar|Criar)")).click()

    # O conjunto novo aparece (detalhe ou lista), com o nome dado
    expect(page).to_have_url(re.compile(rf"^{re.escape(APP_URL)}/outfits(/\d+)?$"))
    expect(page.get_by_text(nome).first).to_be_visible()


def test_OTF03_conjunto_com_uma_so_peca_e_recusado(conjuntos: Page):
    page = conjuntos
    abrir_novo_conjunto(page)
    pecas = pecas_para_escolher(page)
    pecas.first.wait_for()

    page.get_by_label("Nome").fill(f"E2E {uuid.uuid4().hex[:6]}")
    pecas.nth(0).check()
    guardar = page.get_by_role("button", name=re.compile("^(Guardar|Criar)"))
    # A página pode desativar o botão ou mostrar o erro do 422 (pecas: «escolhe pelo menos 2 peças»)
    if guardar.is_enabled():
        guardar.click()
        expect(page.get_by_text(re.compile("pelo menos 2 peças", re.I)).first).to_be_visible()
    expect(page).to_have_url(f"{APP_URL}/outfits/new")
