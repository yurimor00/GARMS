"""EAPI: peças e catálogo (SCRUM-122, contracts/openapi.yaml 2.0.3, tag Peças) com um token real do Auth0.

Percorre a cadeia toda: EAPI (token, Redis) → Wardrobe PAPI → Wardrobe SAPI → MySQL, e para o catálogo
EAPI → Wardrobe SAPI. Confirma o que os testes unitários (services/eapi/test) não mostram: o utilizador
vem mesmo do token, o X-Total-Count chega à app, o Location do 201 aponta para a peça certa, e os 404
de posse (NFR-05) e os 422 da Wardrobe PAPI passam a EAPI sem mudanças.

Sem as credenciais do utilizador de teste, os testes com token são saltados; os de 401 correm sempre.
Fotos (SCRUM-120): cada peça precisa de uma foto real, enviada pela própria EAPI (POST /photos, ADD-01) para o
bucket fotos-testes. Sem SUPABASE_URL, os testes que criam peças são saltados (ver conftest.py).
"""

import re
import uuid

import pytest

from conftest import (
    TAMANHO_MAXIMO_FOTO,
    USER_SAPI_URL,
    WARDROBE_PAPI_URL,
    exigir_supabase,
    ficheiro,
    imagem_png,
    registar_fotos,
    validar_formato_erro,
)

CAMPOS_RESUMO = {"idPeca", "nome", "categoria", "estacao", "corNome", "corCodigo", "miniaturaUrl", "favorita"}
CAMPOS_PECA = CAMPOS_RESUMO | {"fotoUrl", "estadoFoto", "etiquetasMeteo", "dataCriado", "usos"}


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def id_teste1(eapi, token_teste1) -> int:
    resposta = eapi.get("/api/v1/me", headers=_auth(token_teste1))
    assert resposta.status == 200, resposta.text()
    return resposta.json()["idUtilizador"]


@pytest.fixture(scope="module")
def catalogo(eapi, token_teste1) -> dict:
    resposta = eapi.get("/api/v1/catalog", headers=_auth(token_teste1))
    assert resposta.status == 200, resposta.text()
    return resposta.json()


def _enviar_foto(eapi, token, id_utilizador, conteudo=None, **opcoes):
    """ADD-01 pela EAPI, com o token; marca o utilizador para lhe apagar as fotos no fim."""
    exigir_supabase()
    registar_fotos(id_utilizador)
    multipart = ficheiro(imagem_png() if conteudo is None else conteudo, **opcoes)
    return eapi.post("/api/v1/photos", headers=_auth(token), multipart=multipart)


@pytest.fixture(scope="module")
def foto_teste1(eapi, token_teste1, id_teste1) -> str:
    """Uma foto real do utilizador de teste 1, usada pelas peças dos testes."""
    resposta = _enviar_foto(eapi, token_teste1, id_teste1)
    assert resposta.status == 201, resposta.text()
    return resposta.json()["foto"]


def _dados_peca(foto, catalogo, **outros):
    casacos = next(c["idCategoria"] for c in catalogo["categorias"] if c["nome"] == "Casacos")
    impermeavel = next(e["idEtiquetaMeteorologica"] for e in catalogo["etiquetasMeteo"] if e["codigo"] == "impermeavel")
    return {
        "foto": foto,
        "nome": f"Casaco EAPI {uuid.uuid4().hex[:6]}",
        "idCategoria": casacos,
        "estacao": ["inverno", "outono"],
        "corNome": "azul-marinho",
        "corCodigo": "#1E3A8A",
        "etiquetasMeteo": [impermeavel],
        **outros,
    }


@pytest.fixture
def peca(eapi, token_teste1, foto_teste1, catalogo):
    """Uma peça nova do utilizador de teste 1, eliminada no fim (a BD local não fica com lixo)."""
    resposta = eapi.post("/api/v1/pieces", headers=_auth(token_teste1), data=_dados_peca(foto_teste1, catalogo))
    assert resposta.status == 201, resposta.text()
    criada = resposta.json()
    yield criada
    eapi.delete(f"/api/v1/pieces/{criada['idPeca']}", headers=_auth(token_teste1))


# --- Sem token: 401 em todas as rotas (correm sempre, sem credenciais) ---


@pytest.mark.parametrize(
    "metodo, caminho",
    [
        ("get", "/api/v1/catalog"),
        ("post", "/api/v1/photos"),
        ("get", "/api/v1/pieces"),
        ("post", "/api/v1/pieces"),
        ("get", "/api/v1/pieces/1"),
        ("patch", "/api/v1/pieces/1"),
        ("delete", "/api/v1/pieces/1"),
        ("put", "/api/v1/pieces/1/favourite"),
    ],
)
def test_WDB_sem_token_401(eapi, metodo, caminho):
    resposta = getattr(eapi, metodo)(caminho)
    assert resposta.status == 401
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "NAO_AUTENTICADO"


# --- WDB-02 catálogo ---


def test_WDB02_catalogo_200(catalogo):
    assert set(catalogo) == {"categorias", "estacoes", "estilos", "etiquetasMeteo"}
    assert catalogo["estacoes"] == ["primavera", "verao", "outono", "inverno"]
    nomes = {c["nome"] for c in catalogo["categorias"]}
    assert {"Casacos", "Calçado"} <= nomes
    assert all(e["grupo"] in ("temperatura", "condicao") for e in catalogo["etiquetasMeteo"])


# --- ADD-01 enviar a foto ---


def test_ADD01_enviar_foto_201_e_o_link_abre(playwright, eapi, token_teste1, id_teste1):
    resposta = _enviar_foto(eapi, token_teste1, id_teste1, nome="casaco.png")
    assert resposta.status == 201, resposta.text()
    foto = resposta.json()
    assert set(foto) == {"foto", "url"}
    # A pasta é a do utilizador do token: a app nunca diz de quem é a foto
    assert re.fullmatch(rf"pecas/{id_teste1}/[0-9a-f-]{{36}}\.png", foto["foto"]), foto["foto"]
    contexto = playwright.request.new_context()
    imagem = contexto.get(foto["url"])
    assert imagem.status == 200
    assert imagem.headers["content-type"] == "image/png"
    contexto.dispose()


@pytest.mark.parametrize(
    "excesso",
    [
        pytest.param(1, id="pouco-acima-de-5MB-corta-a-PAPI"),
        pytest.param(1024 * 1024, id="6MB-corta-logo-a-EAPI"),
    ],
)
def test_ADD01_ficheiro_grande_413(eapi, token_teste1, id_teste1, excesso):
    resposta = _enviar_foto(eapi, token_teste1, id_teste1, imagem_png() + bytes(TAMANHO_MAXIMO_FOTO + excesso))
    assert resposta.status == 413
    validar_formato_erro(resposta.json())
    assert resposta.json() == {"codigo": "FICHEIRO_GRANDE", "mensagem": "Ficheiro maior que 5 MB"}


def test_ADD01_nao_e_imagem_415(eapi, token_teste1, id_teste1):
    resposta = _enviar_foto(eapi, token_teste1, id_teste1, b"isto e texto, nao uma foto", nome="nota.txt", tipo="text/plain")
    assert resposta.status == 415
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "FORMATO_INVALIDO"


def test_ADD01_sem_multipart_415(eapi, token_teste1):
    resposta = eapi.post("/api/v1/photos", headers=_auth(token_teste1), data={"ficheiro": "abc"})
    assert resposta.status == 415
    assert resposta.json()["codigo"] == "FORMATO_INVALIDO"


# --- ADD-02 criar ---


def test_ADD02_criar_201_com_location(eapi, token_teste1, peca):
    assert set(peca) == {"idPeca", "estadoFoto"}
    # A miniatura foi gerada no POST /photos
    assert peca["estadoFoto"] == "processada"
    # Location aponta para a peça criada, que se consegue abrir
    resposta = eapi.get(f"/api/v1/pieces/{peca['idPeca']}", headers=_auth(token_teste1))
    assert resposta.status == 200


def test_ADD02_location_no_cabecalho(eapi, token_teste1, foto_teste1, catalogo):
    resposta = eapi.post("/api/v1/pieces", headers=_auth(token_teste1), data=_dados_peca(foto_teste1, catalogo))
    assert resposta.status == 201, resposta.text()
    id_peca = resposta.json()["idPeca"]
    try:
        assert resposta.headers["location"] == f"/api/v1/pieces/{id_peca}"
    finally:
        eapi.delete(f"/api/v1/pieces/{id_peca}", headers=_auth(token_teste1))


def test_ADD02_foto_de_outra_pasta_404_foto_invalida(eapi, token_teste1, id_teste1, catalogo):
    dados = _dados_peca(f"pecas/{id_teste1 + 100000}/x.jpg", catalogo)
    resposta = eapi.post("/api/v1/pieces", headers=_auth(token_teste1), data=dados)
    assert resposta.status == 404
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "FOTO_INVALIDA"


def test_ADD02_sem_campos_422_com_campos(eapi, token_teste1):
    resposta = eapi.post("/api/v1/pieces", headers=_auth(token_teste1), data={})
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "VALIDACAO"
    assert {"nome", "foto", "idCategoria"} <= {c["campo"] for c in corpo["campos"]}


# --- WDB-01 listar ---


def test_WDB01_lista_com_x_total_count_e_filtro(eapi, token_teste1, peca):
    detalhe = eapi.get(f"/api/v1/pieces/{peca['idPeca']}", headers=_auth(token_teste1)).json()
    resposta = eapi.get("/api/v1/pieces", headers=_auth(token_teste1), params={"q": detalhe["nome"], "size": 5})
    assert resposta.status == 200, resposta.text()
    assert re.fullmatch(r"\d+", resposta.headers["x-total-count"])
    itens = resposta.json()["items"]
    assert [p["idPeca"] for p in itens] == [peca["idPeca"]]
    assert set(itens[0]) == CAMPOS_RESUMO


def test_WDB01_size_invalido_422(eapi, token_teste1):
    resposta = eapi.get("/api/v1/pieces", headers=_auth(token_teste1), params={"size": 500})
    assert resposta.status == 422
    validar_formato_erro(resposta.json())


# --- WDB-03 detalhe ---


def test_WDB03_detalhe_200_schema_peca(eapi, token_teste1, peca):
    resposta = eapi.get(f"/api/v1/pieces/{peca['idPeca']}", headers=_auth(token_teste1))
    assert resposta.status == 200
    detalhe = resposta.json()
    assert set(detalhe) == CAMPOS_PECA
    assert detalhe["usos"] == 0
    assert detalhe["favorita"] is False


@pytest.mark.parametrize("id_peca", ["abc", "0", "999999999"])
def test_WDB03_id_invalido_ou_inexistente_404(eapi, token_teste1, id_peca):
    resposta = eapi.get(f"/api/v1/pieces/{id_peca}", headers=_auth(token_teste1))
    assert resposta.status == 404
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "NAO_ENCONTRADO"


def test_WDB03_peca_de_outra_pessoa_404(eapi, token_teste1, user_sapi, wardrobe_papi, catalogo):
    # NFR-05: a peça existe, mas é de outro utilizador (criado diretamente nos serviços internos)
    aleatorio = uuid.uuid4().hex[:12]
    outro = user_sapi.post(
        f"{USER_SAPI_URL}/users",
        data={"authSub": f"teste|eapi-{aleatorio}", "nome": "Outro", "email": f"eapi-{aleatorio}@teste.garms.pt"},
    )
    assert outro.status == 201, outro.text()
    id_outro = outro.json()["idUtilizador"]
    exigir_supabase()
    registar_fotos(id_outro)
    foto = wardrobe_papi.post(f"{WARDROBE_PAPI_URL}/photos", headers={"X-User-Id": str(id_outro)}, multipart=ficheiro(imagem_png()))
    assert foto.status == 201, foto.text()
    criada = wardrobe_papi.post(
        f"{WARDROBE_PAPI_URL}/pieces", headers={"X-User-Id": str(id_outro)}, data=_dados_peca(foto.json()["foto"], catalogo)
    )
    assert criada.status == 201, criada.text()
    id_peca = criada.json()["idPeca"]

    for metodo, extra in [("get", {}), ("patch", {"data": {"nome": "x"}}), ("delete", {})]:
        resposta = getattr(eapi, metodo)(f"/api/v1/pieces/{id_peca}", headers=_auth(token_teste1), **extra)
        assert resposta.status == 404, f"{metodo}: {resposta.status}"
        assert resposta.json()["codigo"] == "NAO_ENCONTRADO"


# --- WDB-04, WDB-05, WDB-06 ---


def test_WDB04_editar_so_o_nome(eapi, token_teste1, peca):
    resposta = eapi.patch(f"/api/v1/pieces/{peca['idPeca']}", headers=_auth(token_teste1), data={"nome": "Casaco de chuva"})
    assert resposta.status == 200, resposta.text()
    alterada = resposta.json()
    assert alterada["nome"] == "Casaco de chuva"
    assert alterada["estacao"] == ["outono", "inverno"]


def test_WDB04_nome_demasiado_longo_422(eapi, token_teste1, peca):
    resposta = eapi.patch(f"/api/v1/pieces/{peca['idPeca']}", headers=_auth(token_teste1), data={"nome": "x" * 46})
    assert resposta.status == 422
    assert resposta.json()["campos"] == [{"campo": "nome", "erro": "máximo 45 caracteres"}]


def test_WDB05_favorita_idempotente(eapi, token_teste1, peca):
    caminho = f"/api/v1/pieces/{peca['idPeca']}/favourite"
    for _ in range(2):
        resposta = eapi.put(caminho, headers=_auth(token_teste1), data={"favorita": True})
        assert resposta.status == 200
        assert resposta.json() == {"favorita": True}
    assert eapi.get(f"/api/v1/pieces/{peca['idPeca']}", headers=_auth(token_teste1)).json()["favorita"] is True


def test_WDB06_eliminar_204_e_depois_404(eapi, token_teste1, foto_teste1, catalogo):
    criada = eapi.post("/api/v1/pieces", headers=_auth(token_teste1), data=_dados_peca(foto_teste1, catalogo)).json()
    caminho = f"/api/v1/pieces/{criada['idPeca']}"
    resposta = eapi.delete(caminho, headers=_auth(token_teste1))
    assert resposta.status == 204
    assert resposta.body() == b""
    assert eapi.get(caminho, headers=_auth(token_teste1)).status == 404
    assert eapi.delete(caminho, headers=_auth(token_teste1)).status == 404
