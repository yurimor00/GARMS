"""F4 Conjuntos: listar e criar um conjunto com 2 ou mais peças (OTF-01, OTF-03, SCRUM-114).

Na API real precisam do /outfits nas três camadas (SCRUM-123) e de pelo menos 2 peças de categorias
diferentes no utilizador de teste. Cada execução cria um conjunto «E2E …».

As peças escolhem-se com botões (aria-pressed) e cada peça vai para o espaço da sua categoria
(Parte de cima, Parte de baixo, Casaco, Calçado). Uma parte de cima pode ir para Parte de cima
ou Casaco; outra peça da mesma categoria substitui a anterior quando os espaços estão ocupados. Por isso
escolhem-se peças até o contador mostrar o número pedido.
"""

import re
import uuid

import pytest
from playwright.sync_api import Page, expect

from conftest import APP_URL, ir_para, saltar_se_em_construcao

CONTADOR = re.compile(r"^\d+ selecionadas?$")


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


def escolher_pecas(page: Page, quantas: int) -> bool:
    """Clica nas peças até o contador chegar a `quantas`. Devolve False se não houver peças que cheguem."""
    regiao = page.get_by_role("region", name="Selecionar peças")
    pecas = regiao.locator("ul button")
    pecas.first.wait_for()
    contador = regiao.get_by_text(CONTADOR)
    for indice in range(pecas.count()):
        pecas.nth(indice).click()
        page.wait_for_timeout(150)
        if int(contador.inner_text().split()[0]) >= quantas:
            return True
    return False


def botao_guardar(page: Page):
    return page.get_by_role("button", name=re.compile("^(Guardar|Criar)")).locator("visible=true").first


def test_OTF01_lista_de_conjuntos_ou_estado_vazio(conjuntos: Page):
    lista = conjuntos.locator("main a[href^='/outfits/']:not([href='/outfits/new'])")
    vazio = conjuntos.get_by_role("heading", name=re.compile("Ainda não tens conjuntos"))
    expect(lista.first.or_(vazio)).to_be_visible()


def test_OTF03_criar_conjunto_com_duas_pecas(conjuntos: Page):
    page = conjuntos
    nome = f"E2E {uuid.uuid4().hex[:6]}"
    abrir_novo_conjunto(page)

    if not escolher_pecas(page, 2):
        pytest.skip("o utilizador de teste precisa de pelo menos 2 peças de categorias diferentes")

    page.get_by_label("Nome").fill(nome)
    botao_guardar(page).click()

    # O conjunto novo aparece (detalhe ou lista), com o nome dado
    expect(page).to_have_url(re.compile(rf"^{re.escape(APP_URL)}/outfits(/\d+)?$"))
    expect(page.get_by_text(nome).first).to_be_visible()


def test_OTF03_conjunto_com_uma_so_peca_e_recusado(conjuntos: Page):
    page = conjuntos
    abrir_novo_conjunto(page)
    if not escolher_pecas(page, 1):
        pytest.skip("o utilizador de teste não tem peças")

    page.get_by_label("Nome").fill(f"E2E {uuid.uuid4().hex[:6]}")
    guardar = botao_guardar(page)
    # A página pode desativar o botão ou mostrar o erro (pecas: «pelo menos 2 peças»)
    if guardar.is_enabled():
        guardar.click()
        expect(page.get_by_text(re.compile("pelo menos 2 peças", re.I)).first).to_be_visible()
    expect(page).to_have_url(f"{APP_URL}/outfits/new")