"""F3 Adicionar peça em 3 passos: foto → formulário → guardar (ADD-01, ADD-02, SCRUM-113, NFR-02).

A página ainda é o ecrã «Em construção»: estes testes são saltados até o SCRUM-113 entrar e passam a correr
sozinhos depois. Os rótulos seguem os textos do Figma e as mensagens dos dados falsos (frontend/src/api/falsos);
se a página usar outros, ajusta-se aqui.

Na API real, o passo 1 precisa do POST /photos (SCRUM-120 e SCRUM-122). Cada execução cria uma peça com o
nome «E2E …» no utilizador de teste.
"""

import base64
import re
import uuid

import pytest
from playwright.sync_api import Page, expect

from conftest import APP_URL, entrar_na_app, saltar_se_em_construcao

# PNG de 1×1 píxel: chega para o upload (JPEG, PNG ou WebP até 5 MB)
PNG_1PX = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


@pytest.fixture
def formulario(pagina_vazia: Page) -> Page:
    entrar_na_app(pagina_vazia, "/pieces/new")
    saltar_se_em_construcao(pagina_vazia, "SCRUM-113 (F3)")
    return pagina_vazia


def escolher_foto(page: Page, nome: str, tipo: str, conteudo: bytes) -> None:
    # A página tem dois campos: câmara (com capture) e galeria. O teste usa o da galeria.
    page.locator("input[type='file']:not([capture])").set_input_files({"name": nome, "mimeType": tipo, "buffer": conteudo})


def passar_ao_passo_2(page: Page) -> None:
    continuar = page.get_by_role("button", name="Continuar")
    expect(continuar).to_be_enabled()
    continuar.click()
    expect(page.get_by_label("Nome")).to_be_visible()


def test_ADD02_adicionar_peca_em_3_passos(formulario: Page):
    page = formulario
    nome = f"E2E {uuid.uuid4().hex[:6]}"

    # Passo 1: foto (ADD-01). O «Continuar» só fica ativo depois de a foto chegar ao bucket
    escolher_foto(page, "camisola.png", "image/png", PNG_1PX)
    expect(page.get_by_role("img", name=re.compile("fotografia da peça", re.I))).to_be_visible()
    passar_ao_passo_2(page)

    # Passo 2: detalhes (nome, categoria, cor, estação)
    page.get_by_label("Nome").fill(nome)
    page.get_by_label("Categoria").select_option(label="Partes de cima")
    page.get_by_label("Azul", exact=True).check()
    page.get_by_label("Primavera").check()
    page.get_by_role("button", name="Continuar").click()

    # Passo 3: etiquetas (opcionais) e guardar (ADD-02)
    page.get_by_role("button", name="Guardar peça").click()

    # Ecrã de sucesso e, a partir dele, o detalhe da peça nova
    expect(page.get_by_role("status")).to_contain_text(nome)
    page.get_by_role("link", name="Ver a peça").click()
    expect(page).to_have_url(re.compile(rf"^{re.escape(APP_URL)}/pieces/\d+$"))
    expect(page.get_by_text(nome).first).to_be_visible()


def test_ADD01_ficheiro_que_nao_e_imagem_e_recusado(formulario: Page):
    escolher_foto(formulario, "notas.txt", "text/plain", b"isto nao e uma imagem")
    # 415 TIPO_NAO_SUPORTADO
    expect(formulario.get_by_role("alert")).to_contain_text("JPEG, PNG ou WebP")


def test_ADD02_nome_obrigatorio(formulario: Page):
    page = formulario
    escolher_foto(page, "camisola.png", "image/png", PNG_1PX)
    passar_ao_passo_2(page)
    # Sem nome, o passo 2 não deixa continuar e diz o que falta
    page.get_by_role("button", name="Continuar").click()
    expect(page).to_have_url(f"{APP_URL}/pieces/new")
    expect(page.get_by_text("Escreve o nome da peça.")).to_be_visible()
