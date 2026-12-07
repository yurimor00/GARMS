"""Wardrobe PAPI: testes de integração (SCRUM-121, contracts/wardrobe-papi.yaml).

Correm contra a Wardrobe PAPI do compose, que chama a Wardrobe SAPI (MySQL real) e publica no RabbitMQ
real. Confirmam o que os testes unitários (services/wardrobe-papi/test) não mostram: o caminho completo
PAPI → SAPI → MySQL, o X-Total-Count que passa de um serviço para o outro, os 404 de posse e de peças
eliminadas, e que os eventos chegam mesmo ao exchange dw.events com o envelope e o correlationId certos.

Eventos: o módulo cria uma fila temporária ligada ao dw.events (routing key wardrobe.#) pela API de
gestão do RabbitMQ, lê dela as mensagens e apaga-a no fim. Cada teste usa um utilizador novo (criado
pela User SAPI) e procura só os eventos desse utilizador.

Fotos (SCRUM-120): cada peça precisa de uma foto real, enviada pela própria PAPI (POST /photos) para o bucket
fotos-testes. Sem SUPABASE_URL, os testes que criam peças são saltados (ver conftest.py).
"""

import json
import time
import uuid

import pytest

from conftest import (
    TAMANHO_MAXIMO_FOTO,
    USER_SAPI_URL,
    WARDROBE_PAPI_URL,
    WARDROBE_SAPI_URL,
    exigir_supabase,
    ficheiro,
    imagem_png,
    registar_fotos,
    validar_formato_erro,
)

PIECES = f"{WARDROBE_PAPI_URL}/pieces"
PHOTOS = f"{WARDROBE_PAPI_URL}/photos"
RAIZ = WARDROBE_PAPI_URL.removesuffix("/api/v1")
CAMPOS_RESUMO = {"idPeca", "nome", "categoria", "estacao", "corNome", "corCodigo", "miniaturaUrl", "favorita"}
CAMPOS_PECA = CAMPOS_RESUMO | {"fotoUrl", "estadoFoto", "etiquetasMeteo", "dataCriado", "usos"}
CAMPOS_ENVELOPE = {"eventId", "type", "version", "occurredAt", "correlationId", "idUtilizador", "data"}


def criar_utilizador(user_sapi) -> int:
    aleatorio = uuid.uuid4().hex[:12]
    resposta = user_sapi.post(
        f"{USER_SAPI_URL}/users",
        data={"authSub": f"teste|papi-{aleatorio}", "nome": "Teste PAPI", "email": f"papi-{aleatorio}@teste.garms.pt"},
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


def id_etiqueta(catalogo, codigo):
    return next(e["idEtiquetaMeteorologica"] for e in catalogo["etiquetasMeteo"] if e["codigo"] == codigo)


_ligacao = {}  # o wardrobe_papi do módulo, para os ajudantes das fotos
_fotos_por_utilizador: dict[int, str] = {}


@pytest.fixture(scope="module", autouse=True)
def _ligar_fotos(wardrobe_papi):
    _ligacao["papi"] = wardrobe_papi


def enviar_foto(id_utilizador, conteudo=None, **opcoes):
    """ADD-01 na PAPI, em nome do X-User-Id; marca o utilizador para limpar as fotos no fim."""
    exigir_supabase()
    registar_fotos(id_utilizador)
    multipart = ficheiro(imagem_png() if conteudo is None else conteudo, **opcoes)
    return _ligacao["papi"].post(PHOTOS, headers=cabecalhos(id_utilizador), multipart=multipart)


def foto_de(id_utilizador):
    """Uma foto real do utilizador, reaproveitada pelas peças dele (menos envios ao Supabase)."""
    if id_utilizador not in _fotos_por_utilizador:
        resposta = enviar_foto(id_utilizador)
        assert resposta.status == 201, resposta.text()
        _fotos_por_utilizador[id_utilizador] = resposta.json()["foto"]
    return _fotos_por_utilizador[id_utilizador]


def dados_peca(id_utilizador, catalogo, **outros):
    return {
        "foto": outros.pop("foto", None) or foto_de(id_utilizador),
        "nome": "Casaco impermeável",
        "idCategoria": id_categoria(catalogo, "Casacos"),
        "estacao": ["inverno", "outono"],
        "corNome": "azul-marinho",
        "corCodigo": "#1E3A8A",
        "etiquetasMeteo": [id_etiqueta(catalogo, "impermeavel")],
        **outros,
    }


def cabecalhos(id_utilizador, **outros):
    return {"X-User-Id": str(id_utilizador), **outros}


def criar_peca(wardrobe_papi, id_utilizador, catalogo, **outros):
    resposta = wardrobe_papi.post(PIECES, headers=cabecalhos(id_utilizador), data=dados_peca(id_utilizador, catalogo, **outros))
    assert resposta.status == 201, resposta.text()
    return resposta.json()


# --- Eventos (API de gestão do RabbitMQ) -----------------------------------------------------------


class Eventos:
    """Fila temporária ligada ao dw.events; guarda o que já leu (a leitura tira as mensagens da fila)."""

    def __init__(self, gestao, fila):
        self.gestao, self.fila, self.lidos = gestao, fila, []

    def _ler(self):
        resposta = self.gestao.post(
            f"/api/queues/garms/{self.fila}/get", data={"count": 100, "ackmode": "ack_requeue_false", "encoding": "auto"}
        )
        assert resposta.ok, resposta.text()
        for mensagem in resposta.json():
            self.lidos.append({"envelope": json.loads(mensagem["payload"]), "propriedades": mensagem["properties"]})

    def esperar(self, tipo, id_utilizador, quantos=1, segundos=5.0):
        """Mensagens do tipo e do utilizador indicados (espera até `segundos` que cheguem `quantos`)."""
        fim = time.monotonic() + segundos
        while True:
            self._ler()
            encontrados = [
                m for m in self.lidos if m["envelope"]["type"] == tipo and m["envelope"]["idUtilizador"] == id_utilizador
            ]
            if len(encontrados) >= quantos or time.monotonic() > fim:
                return encontrados
            time.sleep(0.2)


@pytest.fixture(scope="module")
def eventos(rabbit_gestao):
    fila = f"pytest-wardrobe-{uuid.uuid4().hex[:8]}"
    criada = rabbit_gestao.put(
        f"/api/queues/garms/{fila}", data={"durable": False, "auto_delete": False, "arguments": {"x-queue-type": "classic"}}
    )
    assert criada.status in (201, 204), criada.text()
    ligada = rabbit_gestao.post(f"/api/bindings/garms/e/dw.events/q/{fila}", data={"routing_key": "wardrobe.#"})
    assert ligada.status in (201, 204), ligada.text()
    yield Eventos(rabbit_gestao, fila)
    rabbit_gestao.delete(f"/api/queues/garms/{fila}")


# --- Base ----------------------------------------------------------------------------------------


def test_WARDROBEPAPI_health(wardrobe_papi):
    resposta = wardrobe_papi.get(f"{RAIZ}/health")
    assert resposta.status == 200, resposta.text()


def test_WARDROBEPAPI_sem_x_user_id_422(wardrobe_papi):
    resposta = wardrobe_papi.get(PIECES)
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["campos"] == [{"campo": "X-User-Id", "erro": "tem de ser um inteiro maior ou igual a 1"}]


# --- Fotos (ADD-01) -------------------------------------------------------------------------------


def test_ADD01_enviar_foto_201_na_pasta_do_x_user_id(dono):
    resposta = enviar_foto(dono)
    assert resposta.status == 201, resposta.text()
    corpo = resposta.json()
    assert set(corpo) == {"foto", "url"}
    assert corpo["foto"].startswith(f"pecas/{dono}/")
    assert corpo["foto"].endswith(".png")


def test_ADD01_ficheiro_grande_413(dono):
    resposta = enviar_foto(dono, imagem_png() + bytes(TAMANHO_MAXIMO_FOTO))
    assert resposta.status == 413
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "FICHEIRO_GRANDE"


def test_ADD01_nao_e_imagem_415(dono):
    resposta = enviar_foto(dono, b"isto e texto, nao uma foto", nome="nota.txt", tipo="text/plain")
    assert resposta.status == 415
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "FORMATO_INVALIDO"


def test_ADD01_sem_x_user_id_422(wardrobe_papi):
    resposta = wardrobe_papi.post(PHOTOS, multipart=ficheiro(imagem_png()))
    assert resposta.status == 422
    assert resposta.json()["campos"][0]["campo"] == "X-User-Id"


# --- Resumos (ACC-04, PER-04) ---------------------------------------------------------------------


def test_ACC04_summary_conta_as_pecas_do_utilizador(wardrobe_papi, dono, catalogo):
    vazio = wardrobe_papi.get(f"{WARDROBE_PAPI_URL}/summary", headers=cabecalhos(dono))
    assert vazio.status == 200
    assert vazio.json() == {"pecas": 0, "conjuntos": 0, "usos": 0}

    criar_peca(wardrobe_papi, dono, catalogo)
    assert wardrobe_papi.get(f"{WARDROBE_PAPI_URL}/summary", headers=cabecalhos(dono)).json()["pecas"] == 1


# --- Criar (ADD-02) e evento -----------------------------------------------------------------------


def test_ADD02_criar_201_com_peca_do_contrato_e_evento_criada(wardrobe_papi, eventos, dono, catalogo):
    resposta = wardrobe_papi.post(
        PIECES, headers=cabecalhos(dono, **{"X-Correlation-Id": "pytest-criar-1"}), data=dados_peca(dono, catalogo)
    )
    assert resposta.status == 201, resposta.text()
    peca = resposta.json()
    # Sem os campos internos da SAPI (idUtilizador, foto, eliminadaData)
    assert set(peca) == CAMPOS_PECA
    assert peca["estacao"] == ["outono", "inverno"]

    [mensagem] = eventos.esperar("wardrobe.piece.changed", dono)
    envelope = mensagem["envelope"]
    assert set(envelope) == CAMPOS_ENVELOPE
    assert envelope["version"] == 1
    assert envelope["correlationId"] == "pytest-criar-1"
    assert envelope["data"] == {
        "acao": "criada",
        "peca": {
            "idPeca": peca["idPeca"],
            "idCategoria": peca["categoria"]["idCategoria"],
            "estacao": ["outono", "inverno"],
            "corNome": "azul-marinho",
            "etiquetasMeteo": [id_etiqueta(catalogo, "impermeavel")],
            "favorita": False,
        },
    }
    # Mensagem persistente (delivery_mode 2), com o eventId como messageId
    assert mensagem["propriedades"]["delivery_mode"] == 2
    assert mensagem["propriedades"]["message_id"] == envelope["eventId"]


def test_ADD02_foto_de_outro_utilizador_404_e_categoria_inexistente_422(wardrobe_papi, user_sapi, dono, catalogo):
    outro = criar_utilizador(user_sapi)
    # Foto que existe mesmo no bucket, mas na pasta de outra pessoa (NFR-05)
    foto = wardrobe_papi.post(PIECES, headers=cabecalhos(dono), data=dados_peca(dono, catalogo, foto=foto_de(outro)))
    assert foto.status == 404
    assert foto.json()["codigo"] == "FOTO_INVALIDA"

    categoria = wardrobe_papi.post(PIECES, headers=cabecalhos(dono), data=dados_peca(dono, catalogo, idCategoria=99999))
    assert categoria.status == 422
    assert categoria.json()["campos"] == [{"campo": "idCategoria", "erro": "categoria inexistente"}]


def test_ADD02_o_dono_e_o_do_x_user_id_mesmo_com_outro_no_corpo(wardrobe_papi, user_sapi, dono, catalogo):
    outro = criar_utilizador(user_sapi)
    peca = wardrobe_papi.post(PIECES, headers=cabecalhos(dono), data={**dados_peca(dono, catalogo), "idUtilizador": outro}).json()
    assert wardrobe_papi.get(f"{PIECES}/{peca['idPeca']}", headers=cabecalhos(dono)).status == 200
    assert wardrobe_papi.get(f"{PIECES}/{peca['idPeca']}", headers=cabecalhos(outro)).status == 404


# --- Listar e obter (WDB-01, WDB-03) ---------------------------------------------------------------


def test_WDB01_lista_com_x_total_count_vindo_da_sapi(wardrobe_papi, dono, catalogo):
    for nome in ("A", "B", "C"):
        criar_peca(wardrobe_papi, dono, catalogo, nome=nome)
    resposta = wardrobe_papi.get(PIECES, headers=cabecalhos(dono), params={"page": 2, "size": 2})
    assert resposta.status == 200
    assert resposta.headers["x-total-count"] == "3"
    assert [p["nome"] for p in resposta.json()["items"]] == ["A"]
    assert all(set(p) == CAMPOS_RESUMO for p in resposta.json()["items"])


def test_NFR05_peca_de_outra_pessoa_404(wardrobe_papi, user_sapi, dono, catalogo):
    peca = criar_peca(wardrobe_papi, dono, catalogo)
    outro = criar_utilizador(user_sapi)
    for metodo, caminho, corpo in [
        ("get", f"{PIECES}/{peca['idPeca']}", None),
        ("patch", f"{PIECES}/{peca['idPeca']}", {"nome": "Roubado"}),
        ("delete", f"{PIECES}/{peca['idPeca']}", None),
        ("put", f"{PIECES}/{peca['idPeca']}/favourite", {"favorita": True}),
    ]:
        resposta = getattr(wardrobe_papi, metodo)(caminho, headers=cabecalhos(outro), data=corpo)
        assert resposta.status == 404, f"{metodo} {caminho}: {resposta.status}"
        assert resposta.json()["codigo"] == "NAO_ENCONTRADO"
    assert wardrobe_papi.get(f"{PIECES}/{peca['idPeca']}", headers=cabecalhos(dono)).json()["nome"] == peca["nome"]


# --- Alterar, favorita e eliminar (WDB-04, WDB-05, WDB-06) e eventos -------------------------------


def test_WDB04_editar_e_evento_alterada(wardrobe_papi, eventos, dono, catalogo):
    peca = criar_peca(wardrobe_papi, dono, catalogo)
    resposta = wardrobe_papi.patch(f"{PIECES}/{peca['idPeca']}", headers=cabecalhos(dono), data={"nome": "Casaco de chuva"})
    assert resposta.status == 200, resposta.text()
    assert resposta.json()["nome"] == "Casaco de chuva"

    mensagens = eventos.esperar("wardrobe.piece.changed", dono, quantos=2)
    assert [m["envelope"]["data"]["acao"] for m in mensagens] == ["criada", "alterada"]


def test_WDB05_favorita_resumo_e_evento(wardrobe_papi, eventos, dono, catalogo):
    peca = criar_peca(wardrobe_papi, dono, catalogo)
    resposta = wardrobe_papi.put(f"{PIECES}/{peca['idPeca']}/favourite", headers=cabecalhos(dono), data={"favorita": True})
    assert resposta.status == 200
    assert resposta.json() == {"favorita": True}
    assert wardrobe_papi.get(f"{WARDROBE_PAPI_URL}/favourites/summary", headers=cabecalhos(dono)).json() == {
        "pecas": 1,
        "conjuntos": 0,
    }

    [mensagem] = eventos.esperar("wardrobe.favourite.changed", dono)
    assert mensagem["envelope"]["data"] == {"tipo": "peca", "id": peca["idPeca"], "favorito": True}


def test_WDB06_eliminar_204_depois_404_e_evento_eliminada(wardrobe_papi, eventos, dono, catalogo):
    peca = criar_peca(wardrobe_papi, dono, catalogo)
    url = f"{PIECES}/{peca['idPeca']}"

    eliminada = wardrobe_papi.delete(url, headers=cabecalhos(dono))
    assert eliminada.status == 204
    assert eliminada.text() == ""

    # Para o utilizador já não existe: abrir, editar e voltar a eliminar dão 404; sai da lista e do resumo
    assert wardrobe_papi.get(url, headers=cabecalhos(dono)).status == 404
    assert wardrobe_papi.patch(url, headers=cabecalhos(dono), data={"nome": "x"}).status == 404
    assert wardrobe_papi.delete(url, headers=cabecalhos(dono)).status == 404
    assert wardrobe_papi.get(PIECES, headers=cabecalhos(dono)).headers["x-total-count"] == "0"
    assert wardrobe_papi.get(f"{WARDROBE_PAPI_URL}/summary", headers=cabecalhos(dono)).json()["pecas"] == 0

    mensagens = eventos.esperar("wardrobe.piece.changed", dono, quantos=2)
    assert [m["envelope"]["data"]["acao"] for m in mensagens] == ["criada", "eliminada"]


def test_WDB04_corpo_sem_campos_do_contrato_422(wardrobe_papi, dono, catalogo):
    peca = criar_peca(wardrobe_papi, dono, catalogo)
    resposta = wardrobe_papi.patch(f"{PIECES}/{peca['idPeca']}", headers=cabecalhos(dono), data={"favorita": True})
    assert resposta.status == 422
    assert resposta.json()["campos"] == [{"campo": "corpo", "erro": "enviar pelo menos um campo para alterar"}]
