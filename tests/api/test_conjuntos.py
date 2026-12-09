"""Conjuntos: testes de integração na Wardrobe PAPI e EAPI (OTF-01 a OTF-06)."""

import json
import time
import uuid

import pytest

from conftest import (
    EAPI_URL,
    USER_SAPI_URL,
    WARDROBE_PAPI_URL,
    WARDROBE_SAPI_URL,
    exigir_supabase,
    ficheiro,
    imagem_png,
    registar_fotos,
    validar_formato_erro,
)

OUTFITS_PAPI = f"{WARDROBE_PAPI_URL}/outfits"
OUTFITS_EAPI = f"{EAPI_URL}/api/v1/outfits"
PIECES_PAPI = f"{WARDROBE_PAPI_URL}/pieces"
PHOTOS_PAPI = f"{WARDROBE_PAPI_URL}/photos"

CAMPOS_CONJUNTO = {"idConjunto", "nome", "codigoEstilo", "conjuntoFavorito", "pecas", "usos"}


def criar_utilizador(user_sapi) -> int:
    aleatorio = uuid.uuid4().hex[:12]
    resposta = user_sapi.post(
        f"{USER_SAPI_URL}/users",
        data={
            "authSub": f"teste|conj-{aleatorio}",
            "nome": "Teste Conjuntos",
            "email": f"conj-{aleatorio}@teste.garms.pt",
        },
    )
    assert resposta.status == 201, resposta.text()
    return resposta.json()["idUtilizador"]


@pytest.fixture
def dono(user_sapi) -> int:
    return criar_utilizador(user_sapi)


@pytest.fixture(scope="module")
def catalogo(wardrobe_sapi) -> dict:
    resposta = wardrobe_sapi.get(f"{WARDROBE_SAPI_URL}/catalog")
    assert resposta.status == 200, resposta.text()
    return resposta.json()


def id_categoria(catalogo, nome):
    return next(c["idCategoria"] for c in catalogo["categorias"] if c["nome"] == nome)


def cabecalhos(id_utilizador, **outros):
    return {"X-User-Id": str(id_utilizador), **outros}


def criar_duas_pecas(wardrobe_papi, id_utilizador, catalogo) -> list[int]:
    """Cria duas peças ativas para o utilizador (exige Supabase configurado)."""
    exigir_supabase()
    registar_fotos(id_utilizador)
    ids = []
    for idx, nome in enumerate(("T-shirt base", "Calças ganga"), start=1):
        foto_res = wardrobe_papi.post(
            PHOTOS_PAPI,
            headers=cabecalhos(id_utilizador),
            multipart=ficheiro(imagem_png(), nome=f"peca-{idx}.png"),
        )
        assert foto_res.status == 201, foto_res.text()
        caminho_foto = foto_res.json()["foto"]

        peca_res = wardrobe_papi.post(
            PIECES_PAPI,
            headers=cabecalhos(id_utilizador),
            data={
                "foto": caminho_foto,
                "nome": nome,
                "idCategoria": id_categoria(catalogo, "Casacos"),
                "estacao": ["outono"],
                "corNome": "preto",
                "corCodigo": "#000000",
                "etiquetasMeteo": [],
            },
        )
        assert peca_res.status == 201, peca_res.text()
        ids.append(peca_res.json()["idPeca"])
    return ids


class EventosConjunto:
    def __init__(self, gestao, fila):
        self.gestao, self.fila, self.lidos = gestao, fila, []

    def _ler(self):
        resposta = self.gestao.post(
            f"/api/queues/garms/{self.fila}/get",
            data={"count": 100, "ackmode": "ack_requeue_false", "encoding": "auto"},
        )
        assert resposta.ok, resposta.text()
        for mensagem in resposta.json():
            self.lidos.append(json.loads(mensagem["payload"]))

    def esperar(self, tipo, id_utilizador, quantos=1, segundos=5.0):
        fim = time.monotonic() + segundos
        while True:
            self._ler()
            encontrados = [
                env for env in self.lidos if env.get("type") == tipo and env.get("idUtilizador") == id_utilizador
            ]
            if len(encontrados) >= quantos or time.monotonic() > fim:
                return encontrados
            time.sleep(0.2)


@pytest.fixture(scope="module")
def eventos(rabbit_gestao):
    fila = f"pytest-conjuntos-{uuid.uuid4().hex[:8]}"
    criada = rabbit_gestao.put(
        f"/api/queues/garms/{fila}",
        data={"durable": False, "auto_delete": False, "arguments": {"x-queue-type": "classic"}},
    )
    assert criada.status in (201, 204), criada.text()
    ligada = rabbit_gestao.post(
        f"/api/bindings/garms/e/dw.events/q/{fila}",
        data={"routing_key": "wardrobe.#"},
    )
    assert ligada.status in (201, 204), ligada.text()
    yield EventosConjunto(rabbit_gestao, fila)
    rabbit_gestao.delete(f"/api/queues/garms/{fila}")


def test_OTF03_criar_422_com_menos_de_duas_pecas(wardrobe_papi, dono):
    resposta = wardrobe_papi.post(
        OUTFITS_PAPI,
        headers=cabecalhos(dono),
        data={"nome": "Incompleto", "codigoEstilo": "casual", "pecas": [1]},
    )
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert any(c.get("campo") == "pecas" for c in corpo.get("campos", []))


def test_OTF01_OTF02_OTF03_OTF04_OTF05_OTF06_fluxo_completo(
    wardrobe_papi, user_sapi, eventos, dono, catalogo
):
    pecas_ids = criar_duas_pecas(wardrobe_papi, dono, catalogo)
    outro = criar_utilizador(user_sapi)

    # OTF-03: criar conjunto
    criado_res = wardrobe_papi.post(
        OUTFITS_PAPI,
        headers=cabecalhos(dono),
        data={"nome": "Ida à faculdade", "codigoEstilo": "casual", "pecas": pecas_ids},
    )
    assert criado_res.status == 201, criado_res.text()
    criado = criado_res.json()
    assert set(criado) == CAMPOS_CONJUNTO
    id_conjunto = criado["idConjunto"]

    # OTF-01: listar com paginação e X-Total-Count
    lista_res = wardrobe_papi.get(
        OUTFITS_PAPI,
        headers=cabecalhos(dono),
        params={"codigoEstilo": "casual", "page": 1, "size": 15},
    )
    assert lista_res.status == 200, lista_res.text()
    assert int(lista_res.headers["x-total-count"]) >= 1
    assert any(item["idConjunto"] == id_conjunto for item in lista_res.json()["items"])

    # OTF-02: obter detalhe e validar 404 para outro utilizador
    detalhe_res = wardrobe_papi.get(f"{OUTFITS_PAPI}/{id_conjunto}", headers=cabecalhos(dono))
    assert detalhe_res.status == 200
    assert detalhe_res.json()["nome"] == "Ida à faculdade"

    posse_res = wardrobe_papi.get(f"{OUTFITS_PAPI}/{id_conjunto}", headers=cabecalhos(outro))
    assert posse_res.status == 404
    assert posse_res.json()["codigo"] == "NAO_ENCONTRADO"

    # OTF-04: editar conjunto
    edit_res = wardrobe_papi.patch(
        f"{OUTFITS_PAPI}/{id_conjunto}",
        headers=cabecalhos(dono),
        data={"nome": "Ida à faculdade (outono)"},
    )
    assert edit_res.status == 200
    assert edit_res.json()["nome"] == "Ida à faculdade (outono)"

    # OTF-06: marcar favorito e confirmar evento wardrobe.favourite.changed
    fav_res = wardrobe_papi.put(
        f"{OUTFITS_PAPI}/{id_conjunto}/favourite",
        headers=cabecalhos(dono),
        data={"conjuntoFavorito": True},
    )
    assert fav_res.status == 200
    assert fav_res.json() == {"conjuntoFavorito": True}
    assert eventos.esperar("wardrobe.favourite.changed", dono, quantos=1)

    # OTF-05: eliminar conjunto
    del_res = wardrobe_papi.delete(f"{OUTFITS_PAPI}/{id_conjunto}", headers=cabecalhos(dono))
    assert del_res.status == 204
    assert wardrobe_papi.get(f"{OUTFITS_PAPI}/{id_conjunto}", headers=cabecalhos(dono)).status == 404
    assert len(eventos.esperar("wardrobe.outfit.changed", dono, quantos=3)) >= 3


def test_EAPI_outfits_401_sem_token(eapi):
    resposta = eapi.get(OUTFITS_EAPI)
    assert resposta.status == 401
    validar_formato_erro(resposta.json())