"""EAPI: foto de perfil (PER-02), exportar os dados (PER-07) e eliminar a conta (PER-08), com um token real do Auth0.

contracts/openapi.yaml 2.0.x, tag Conta. Percorre a cadeia toda, o que os testes unitários não mostram:
- PER-02: EAPI → Account PAPI → Wardrobe SAPI (bucket, pasta avatares/{idUtilizador}/) + User SAPI (fotoPerfil);
- PER-07: a EAPI junta a Account PAPI (conta e preferências) e a Wardrobe PAPI (peças, conjuntos, histórico, eventos);
- PER-08: só os casos que NÃO apagam a conta (sem token, token inválido).

PER-08 sem o 204 nem o 401 REAUTENTICACAO_NECESSARIA: o token de teste é pedido na hora, por isso o login conta
sempre como recente (claim https://garms/auth_time com menos de 5 minutos). Um DELETE /me com ele apagava mesmo
o utilizador de teste no Auth0 e na BD. A regra dos 5 minutos está nos testes unitários (services/eapi/test/
me-eliminar.test.js, loginRecente).

Sem as credenciais do utilizador de teste, os testes com token são saltados; os de 401 correm sempre.
Os que enviam uma foto real precisam do Supabase (SUPABASE_URL) e as fotos são apagadas no fim da sessão
(conftest.py). A conta continua a funcionar depois: sem o ficheiro, o GET /me devolve a conta sem foto.
"""

import os
import uuid

import pytest

from conftest import (
    TAMANHO_MAXIMO_FOTO,
    WARDROBE_SAPI_URL,
    exigir_supabase,
    ficheiro,
    imagem_png,
    registar_fotos,
    validar_formato_erro,
)

CAMPOS_CONTA = {"idUtilizador", "nome", "email", "fotoPerfilUrl", "dataCriado"}
CAMPOS_EXPORTACAO = {"conta", "preferencias", "pecas", "conjuntos", "historico", "eventos"}


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def id_teste1(eapi, token_teste1) -> int:
    resposta = eapi.get("/api/v1/me", headers=_auth(token_teste1))
    assert resposta.status == 200, resposta.text()
    return resposta.json()["idUtilizador"]


@pytest.fixture(scope="module", autouse=True)
def apagar_fotos_no_fim_do_modulo(playwright, request):
    """Apaga logo as fotos do utilizador de teste 1 no fim deste ficheiro, sem esperar pelo fim da sessão.

    O PER-02 deixa-lhe uma foto de perfil real, e o link assinado muda em cada pedido: os testes seguintes que
    comparam a conta (ex.: test_me.py) dariam falsos erros. Sem o ficheiro, a conta volta a vir sem foto.
    """
    yield
    chave = os.environ.get("INTERNAL_API_KEY")
    id_utilizador = getattr(request.module, "_ID_COM_FOTOS", None)
    if not chave or id_utilizador is None:
        return
    contexto = playwright.request.new_context(extra_http_headers={"X-Internal-Api-Key": chave})
    resposta = contexto.delete(f"{WARDROBE_SAPI_URL}/photos", params={"idUtilizador": id_utilizador})
    if resposta.status != 204:
        print(f"aviso: não foi possível apagar as fotos do utilizador {id_utilizador} (HTTP {resposta.status})")
    contexto.dispose()


def _marcar_fotos(id_utilizador):
    """Fotos a apagar no fim deste ficheiro (e, por segurança, também no fim da sessão)."""
    global _ID_COM_FOTOS
    _ID_COM_FOTOS = id_utilizador
    registar_fotos(id_utilizador)


_ID_COM_FOTOS = None


def _mudar_foto(eapi, token, conteudo=None, **opcoes):
    """PUT /me/avatar com o campo «ficheiro» (FicheiroImagem)."""
    multipart = ficheiro(imagem_png() if conteudo is None else conteudo, **opcoes)
    return eapi.put("/api/v1/me/avatar", headers=_auth(token), multipart=multipart)


# --- Sem token: 401 NAO_AUTENTICADO (correm sempre, sem credenciais) ---


@pytest.mark.parametrize(
    "metodo, caminho",
    [
        pytest.param("put", "/api/v1/me/avatar", id="PER02"),
        pytest.param("get", "/api/v1/me/export", id="PER07"),
        pytest.param("delete", "/api/v1/me", id="PER08"),
    ],
)
def test_PER_sem_token_401(eapi, metodo, caminho):
    resposta = getattr(eapi, metodo)(caminho)
    assert resposta.status == 401
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "NAO_AUTENTICADO"


# --- PER-02 mudar a foto de perfil ---


def test_PER02_mudar_foto_200_e_o_link_abre(playwright, eapi, token_teste1, id_teste1):
    exigir_supabase()
    _marcar_fotos(id_teste1)
    resposta = _mudar_foto(eapi, token_teste1, nome="perfil.png")
    assert resposta.status == 200, resposta.text()
    corpo = resposta.json()
    # FotoPerfil: só o link assinado; o caminho no bucket fica entre serviços
    assert set(corpo) == {"fotoPerfilUrl"}
    assert corpo["fotoPerfilUrl"].startswith("https://")
    contexto = playwright.request.new_context()
    imagem = contexto.get(corpo["fotoPerfilUrl"])
    assert imagem.status == 200
    assert imagem.headers["content-type"].startswith("image/")
    contexto.dispose()


def test_PER02_a_foto_nova_aparece_no_me(eapi, token_teste1, id_teste1):
    exigir_supabase()
    _marcar_fotos(id_teste1)
    assert _mudar_foto(eapi, token_teste1).status == 200
    # User SAPI guardou o caminho em Utilizador.fotoPerfil: o GET /me já devolve um link
    me = eapi.get("/api/v1/me", headers=_auth(token_teste1)).json()
    assert isinstance(me["fotoPerfilUrl"], str) and me["fotoPerfilUrl"].startswith("https://")


@pytest.mark.parametrize(
    "excesso",
    [
        pytest.param(1, id="pouco-acima-de-5MB-corta-a-PAPI"),
        pytest.param(1024 * 1024, id="6MB-corta-logo-a-EAPI"),
    ],
)
def test_PER02_ficheiro_grande_413(eapi, token_teste1, excesso):
    resposta = _mudar_foto(eapi, token_teste1, imagem_png() + bytes(TAMANHO_MAXIMO_FOTO + excesso))
    assert resposta.status == 413
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "FICHEIRO_GRANDE"


def test_PER02_nao_e_imagem_415(eapi, token_teste1):
    resposta = _mudar_foto(eapi, token_teste1, b"isto e texto, nao uma foto", nome="nota.txt", tipo="text/plain")
    assert resposta.status == 415
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "FORMATO_INVALIDO"


def test_PER02_sem_multipart_415(eapi, token_teste1):
    resposta = eapi.put("/api/v1/me/avatar", headers=_auth(token_teste1), data={"ficheiro": "abc"})
    assert resposta.status == 415
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "FORMATO_INVALIDO"

