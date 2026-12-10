"""Conta e preferências (SCRUM-124): PER-01, PER-04, PER-05, PER-06 com os serviços reais.

contracts/account-papi.yaml 2.0.2, contracts/user-sapi.yaml 2.0.1, contracts/openapi.yaml 2.0.5.

Os testes unitários usam serviços falsos. Estes confirmam a cadeia verdadeira:
- Account PAPI → User SAPI → MySQL: o que se grava fica mesmo gravado (lido de volta por outro caminho),
  o PUT das preferências substitui os estilos (transação), as regras (máx. 3 estilos) e o 404 de uma conta
  que já não existe;
- o evento user.preferences.updated chega ao exchange dw.events, com o envelope e o correlationId certos;
- EAPI com um token real do Auth0: a PreferenciasVista sem coordenadas e as escritas pelo caminho público.

Cada teste da Account PAPI usa uma conta nova (POST /accounts, authSub aleatório). Os testes da EAPI usam o
utilizador de teste 1 do Auth0 e repõem no fim o que mudaram.
"""

import json
import time
import uuid

import pytest

from conftest import ACCOUNT_PAPI_URL, USER_SAPI_URL, validar_formato_erro

ME = f"{ACCOUNT_PAPI_URL}/me"
CAMPOS_PREFERENCIAS = {
    "estilos",
    "priorizarFavorito",
    "evitarRepeticao",
    "aprenderComUso",
    "localizacaoAtiva",
    "cidade",
    "latitude",
    "longitude",
    "notificacoesAtivas",
    "lembretesEventosAtivos",
}
CAMPOS_VISTA = (CAMPOS_PREFERENCIAS - {"latitude", "longitude"}) | {"favoritos"}
ESTILO = {"estilos": ["casual", "boho"], "priorizarFavorito": False, "evitarRepeticao": True, "aprenderComUso": False}
CAMPOS_ENVELOPE = {"eventId", "type", "version", "occurredAt", "correlationId", "idUtilizador", "data"}


@pytest.fixture
def conta(account_papi) -> int:
    """Conta nova (ACC-01), com as preferências por omissão. Devolve o idUtilizador."""
    aleatorio = uuid.uuid4().hex[:12]
    resposta = account_papi.post(
        f"{ACCOUNT_PAPI_URL}/accounts",
        data={"authSub": f"teste|per-{aleatorio}", "nome": "Teste PER", "email": f"per-{aleatorio}@teste.garms.pt"},
    )
    assert resposta.status == 201, resposta.text()
    return resposta.json()["idUtilizador"]


def como(id_utilizador, **outros) -> dict:
    return {"X-User-Id": str(id_utilizador), **outros}


# --- Eventos (API de gestão do RabbitMQ) -----------------------------------------------------------


class Eventos:
    """Fila temporária ligada ao dw.events (user.#); guarda o que já leu (ler tira as mensagens da fila)."""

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
    fila = f"pytest-conta-{uuid.uuid4().hex[:8]}"
    criada = rabbit_gestao.put(
        f"/api/queues/garms/{fila}", data={"durable": False, "auto_delete": False, "arguments": {"x-queue-type": "classic"}}
    )
    assert criada.status in (201, 204), criada.text()
    ligada = rabbit_gestao.post(f"/api/bindings/garms/e/dw.events/q/{fila}", data={"routing_key": "user.#"})
    assert ligada.status in (201, 204), ligada.text()
    yield Eventos(rabbit_gestao, fila)
    rabbit_gestao.delete(f"/api/queues/garms/{fila}")


# --- X-User-Id e conta inexistente ---------------------------------------------------------------


def test_PER04_sem_x_user_id_422(account_papi):
    resposta = account_papi.get(f"{ME}/preferences")
    assert resposta.status == 422, resposta.text()
    validar_formato_erro(resposta.json())
    assert resposta.json()["campos"] == [{"campo": "X-User-Id", "erro": "tem de ser um inteiro maior ou igual a 1"}]


def test_PER01_conta_que_ja_nao_existe_404(account_papi):
    # Um id muito alto que nenhum teste chega a criar
    for metodo, caminho, corpo in [
        ("patch", ME, {"nome": "X"}),
        ("get", f"{ME}/preferences", None),
        ("put", f"{ME}/preferences", ESTILO),
        ("put", f"{ME}/notifications", {"notificacoesAtivas": True}),
    ]:
        pedido = getattr(account_papi, metodo)
        resposta = pedido(caminho, headers=como(2_000_000_000), **({"data": corpo} if corpo else {}))
        assert resposta.status == 404, f"{metodo} {caminho}: {resposta.text()}"
        assert resposta.json()["codigo"] == "NAO_ENCONTRADO"


# --- PER-01 ---------------------------------------------------------------------------------------


def test_PER01_alterar_nome_fica_gravado(account_papi, conta):
    resposta = account_papi.patch(ME, headers=como(conta), data={"nome": "  Sara F. ", "email": "outro@teste.garms.pt"})
    assert resposta.status == 200, resposta.text()
    corpo = resposta.json()
    assert corpo["nome"] == "Sara F."
    assert "authSub" not in corpo
    assert corpo["email"].startswith("per-"), "o email é do Auth0 e não se altera"

    lido = account_papi.get(f"{ACCOUNT_PAPI_URL}/accounts/{conta}")
    assert lido.json()["nome"] == "Sara F."


def test_PER01_nome_demasiado_longo_422(account_papi, conta):
    resposta = account_papi.patch(ME, headers=como(conta), data={"nome": "a" * 46})
    assert resposta.status == 422, resposta.text()
    validar_formato_erro(resposta.json())
    assert [c["campo"] for c in resposta.json()["campos"]] == ["nome"]


# --- PER-04 ---------------------------------------------------------------------------------------


def test_PER04_conta_nova_tem_as_preferencias_por_omissao(account_papi, conta):
    resposta = account_papi.get(f"{ME}/preferences", headers=como(conta))
    assert resposta.status == 200, resposta.text()
    assert resposta.json() == {
        "estilos": [],
        "priorizarFavorito": True,
        "evitarRepeticao": True,
        "aprenderComUso": True,
        "localizacaoAtiva": False,
        "cidade": None,
        "latitude": None,
        "longitude": None,
        "notificacoesAtivas": False,
        "lembretesEventosAtivos": False,
    }


# --- PER-05 ---------------------------------------------------------------------------------------


def test_PER05_guardar_preferencias_fica_gravado_e_publica_evento(account_papi, conta, eventos):
    correlation_id = f"pytest-{uuid.uuid4().hex[:8]}"
    resposta = account_papi.put(f"{ME}/preferences", headers=como(conta, **{"X-Correlation-Id": correlation_id}), data=ESTILO)
    assert resposta.status == 200, resposta.text()
    assert resposta.json() == ESTILO

    lido = account_papi.get(f"{ME}/preferences", headers=como(conta)).json()
    assert {k: lido[k] for k in ESTILO} == ESTILO

    recebidos = eventos.esperar("user.preferences.updated", conta)
    assert len(recebidos) == 1, recebidos
    envelope = recebidos[0]["envelope"]
    assert set(envelope) == CAMPOS_ENVELOPE
    assert envelope["correlationId"] == correlation_id
    assert envelope["data"] == ESTILO
    assert recebidos[0]["propriedades"]["delivery_mode"] == 2, "mensagem persistente"


def test_PER05_segundo_put_substitui_os_estilos(account_papi, conta):
    account_papi.put(f"{ME}/preferences", headers=como(conta), data={**ESTILO, "estilos": ["casual", "boho", "classico"]})
    account_papi.put(f"{ME}/preferences", headers=como(conta), data={**ESTILO, "estilos": ["elegante"]})
    assert account_papi.get(f"{ME}/preferences", headers=como(conta)).json()["estilos"] == ["elegante"]

    account_papi.put(f"{ME}/preferences", headers=como(conta), data={**ESTILO, "estilos": []})
    assert account_papi.get(f"{ME}/preferences", headers=como(conta)).json()["estilos"] == []


def test_PER05_mais_de_3_estilos_422_sem_mudar_nada(account_papi, conta, eventos):
    account_papi.put(f"{ME}/preferences", headers=como(conta), data=ESTILO)
    eventos.esperar("user.preferences.updated", conta)  # consome o evento do PUT válido

    for estilos in (["casual", "boho", "classico", "elegante"], ["casual", "casual"], ["gotico"]):
        resposta = account_papi.put(f"{ME}/preferences", headers=como(conta), data={**ESTILO, "estilos": estilos})
        assert resposta.status == 422, resposta.text()
        assert [c["campo"] for c in resposta.json()["campos"]] == ["estilos"]

    assert account_papi.get(f"{ME}/preferences", headers=como(conta)).json()["estilos"] == ESTILO["estilos"]
    assert len(eventos.esperar("user.preferences.updated", conta, quantos=2, segundos=1.5)) == 1, "só o PUT válido publica"


# --- PER-06 ---------------------------------------------------------------------------------------


def test_PER06_ligar_notificacoes_fica_gravado_sem_evento(account_papi, conta, eventos):
    resposta = account_papi.put(f"{ME}/notifications", headers=como(conta), data={"notificacoesAtivas": True})
    assert resposta.status == 200, resposta.text()
    assert resposta.json() == {"notificacoesAtivas": True}
    assert account_papi.get(f"{ME}/preferences", headers=como(conta)).json()["notificacoesAtivas"] is True
    assert eventos.esperar("user.preferences.updated", conta, segundos=1.5) == []


def test_SCRUM97_lembretes_independentes_e_persistentes(account_papi, conta):
    resposta = account_papi.put(f"{ME}/notifications", headers=como(conta), data={"lembretesEventosAtivos": True})
    assert resposta.status == 200, resposta.text()
    assert resposta.json() == {"lembretesEventosAtivos": True}
    prefs = account_papi.get(f"{ME}/preferences", headers=como(conta)).json()
    assert prefs["lembretesEventosAtivos"] is True
    assert prefs["notificacoesAtivas"] is False


def test_PER06_valor_que_nao_e_booleano_422(account_papi, conta):
    resposta = account_papi.put(f"{ME}/notifications", headers=como(conta), data={"notificacoesAtivas": "sim"})
    assert resposta.status == 422, resposta.text()
    assert [c["campo"] for c in resposta.json()["campos"]] == ["notificacoesAtivas"]


# --- User SAPI (o que só ela faz) -----------------------------------------------------------------


def test_SUG05_user_sapi_arredonda_as_coordenadas(user_sapi, conta):
    resposta = user_sapi.patch(
        f"{USER_SAPI_URL}/users/{conta}/preferences",
        data={"localizacaoAtiva": False, "cidade": "Ponta Delgada", "latitude": 37.741234, "longitude": -25.668},
    )
    assert resposta.status == 200, resposta.text()
    corpo = resposta.json()
    assert (corpo["cidade"], corpo["latitude"], corpo["longitude"]) == ("Ponta Delgada", 37.74, -25.67)


def test_PER05_user_sapi_preferencias_de_quem_nao_existe_404(user_sapi):
    resposta = user_sapi.put(f"{USER_SAPI_URL}/users/2000000000/preferences", data=ESTILO)
    assert resposta.status == 404, resposta.text()


# --- EAPI com o token real do Auth0 ---------------------------------------------------------------


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_PER04_eapi_preferencias_vista_sem_coordenadas(eapi, token_teste1):
    resposta = eapi.get("/api/v1/me/preferences", headers=_auth(token_teste1))
    assert resposta.status == 200, resposta.text()
    corpo = resposta.json()
    assert set(corpo) == CAMPOS_VISTA
    favoritos = corpo["favoritos"]
    assert favoritos is None or (isinstance(favoritos["pecas"], int) and isinstance(favoritos["conjuntos"], int))


def test_PER01_PER05_PER06_eapi_escritas_e_repor(eapi, token_teste1):
    """Muda o nome, os estilos e as notificações pelo caminho público e repõe tudo no fim."""
    me = eapi.get("/api/v1/me", headers=_auth(token_teste1)).json()
    antes = eapi.get("/api/v1/me/preferences", headers=_auth(token_teste1)).json()
    try:
        nome = eapi.patch("/api/v1/me", headers=_auth(token_teste1), data={"nome": "Teste Pytest"})
        assert nome.status == 200, nome.text()
        assert nome.json()["nome"] == "Teste Pytest"

        estilo = eapi.put("/api/v1/me/preferences", headers=_auth(token_teste1), data=ESTILO)
        assert estilo.status == 200, estilo.text()
        assert estilo.json() == ESTILO

        # 4 estilos válidos: só a regra do máximo de 3 os recusa (prova a regra pelo caminho público)
        quatro = ["casual", "boho", "classico", "elegante"]
        invalido = eapi.put("/api/v1/me/preferences", headers=_auth(token_teste1), data={**ESTILO, "estilos": quatro})
        assert invalido.status == 422, invalido.text()
        validar_formato_erro(invalido.json())
        assert [c["campo"] for c in invalido.json()["campos"]] == ["estilos"]

        notif = eapi.put("/api/v1/me/notifications", headers=_auth(token_teste1), data={"notificacoesAtivas": True})
        assert notif.status == 200 and notif.json() == {"notificacoesAtivas": True}, notif.text()

        depois = eapi.get("/api/v1/me/preferences", headers=_auth(token_teste1)).json()
        assert {k: depois[k] for k in ESTILO} == ESTILO
        assert depois["notificacoesAtivas"] is True
    finally:
        eapi.patch("/api/v1/me", headers=_auth(token_teste1), data={"nome": me["nome"]})
        eapi.put("/api/v1/me/preferences", headers=_auth(token_teste1), data={k: antes[k] for k in ESTILO})
        eapi.put(
            "/api/v1/me/notifications",
            headers=_auth(token_teste1),
            data={"notificacoesAtivas": antes["notificacoesAtivas"]},
        )
