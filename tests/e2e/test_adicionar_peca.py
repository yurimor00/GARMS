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
    page.locator("input[type='file']").set_input_files({"name": nome, "mimeType": tipo, "buffer": conteudo})


def test_ADD02_adicionar_peca_em_3_passos(formulario: Page):
    page = formulario
    nome = f"E2E {uuid.uuid4().hex[:6]}"

    # Passo 1: foto (ADD-01)
    escolher_foto(page, "camisola.png", "image/png", PNG_1PX)
    expect(page.get_by_role("img", name=re.compile("pré-visualização|foto", re.I)).first).to_be_visible()
    continuar = page.get_by_role("button", name="Continuar")
    if continuar.count():
        continuar.click()

    # Passo 2: formulário
    page.get_by_label("Nome").fill(nome)
    page.get_by_label("Categoria").select_option(label="Partes de cima")
    page.get_by_label("Primavera").check()
    page.get_by_label("Cor").first.fill("Azul")

    # Passo 3: guardar (ADD-02)
    page.get_by_role("button", name=re.compile("^(Guardar|Adicionar)")).click()

    # A peça nova aparece (detalhe ou guarda-roupa), com o nome dado
    expect(page).to_have_url(re.compile(rf"^{re.escape(APP_URL)}/(pieces/\d+|wardrobe)"))
    expect(page.get_by_text(nome).first).to_be_visible()


def test_ADD01_ficheiro_que_nao_e_imagem_e_recusado(formulario: Page):
    escolher_foto(formulario, "notas.txt", "text/plain", b"isto nao e uma imagem")
    # 415 TIPO_NAO_SUPORTADO
    expect(formulario.get_by_role("alert")).to_contain_text("JPEG, PNG ou WebP")


def test_ADD02_nome_obrigatorio(formulario: Page):
    page = formulario
    escolher_foto(page, "camisola.png", "image/png", PNG_1PX)
    continuar = page.get_by_role("button", name="Continuar")
    if continuar.count():
        continuar.click()
    page.get_by_role("button", name=re.compile("^(Guardar|Adicionar)")).click()
    # Fica no formulário e diz o que falta
    expect(page).to_have_url(f"{APP_URL}/pieces/new")
    expect(page.get_by_text(re.compile("obrigatório", re.I)).first).to_be_visible()
