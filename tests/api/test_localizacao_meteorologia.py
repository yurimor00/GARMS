"""Localização e meteorologia (SCRUM-126): SUG-03, SUG-04 e SUG-05 com os serviços reais.

contracts/openapi.yaml 2.0.5, contracts/account-papi.yaml 2.0.2, contracts/weather-sapi.yaml 2.0.0.
Decisão «Localização guardada no Try again e cidade com coordenadas» (Obsidian).

Os testes unitários usam serviços falsos. Estes confirmam a cadeia verdadeira:
- Account PAPI → User SAPI → MySQL: a localização fica gravada (arredondada a 2 casas), o PUT substitui
  tudo (o GPS antigo desaparece), as regras (GPS sem coordenadas, cidade em falta) e o 404;
- o evento user.location.updated chega ao exchange dw.events, com a localização arredondada;
- EAPI com um token real do Auth0: /weather e /locations com o Open-Meteo real (pela Weather SAPI),
  o /weather sem parâmetros com a localização guardada e a LocalizacaoGuardada sem coordenadas.
"""

import uuid

import pytest

from conftest import ACCOUNT_PAPI_URL, saltar_se_meteo_indisponivel, validar_formato_erro
from test_conta_preferencias import Eventos, como

LOCALIZACAO = f"{ACCOUNT_PAPI_URL}/me/location"
CAMPOS_METEOROLOGIA = {"temperatura", "estado", "min", "max", "chuva", "atualizadoEm"}
CAMPOS_CIDADE = {"cidade", "pais", "latitude", "longitude"}
PONTA_DELGADA = {"localizacaoAtiva": False, "cidade": "Ponta Delgada", "latitude": 37.74, "longitude": -25.67}


@pytest.fixture
def conta(account_papi) -> int:
    """Conta nova (ACC-01), com as preferências por omissão (sem localização). Devolve o idUtilizador."""
    aleatorio = uuid.uuid4().hex[:12]
    resposta = account_papi.post(
        f"{ACCOUNT_PAPI_URL}/accounts",
        data={"authSub": f"teste|sug-{aleatorio}", "nome": "Teste SUG", "email": f"sug-{aleatorio}@teste.garms.pt"},
    )
    assert resposta.status == 201, resposta.text()
    return resposta.json()["idUtilizador"]


@pytest.fixture(scope="module")
def eventos(rabbit_gestao):
    fila = f"pytest-local-{uuid.uuid4().hex[:8]}"
    criada = rabbit_gestao.put(
        f"/api/queues/garms/{fila}", data={"durable": False, "auto_delete": False, "arguments": {"x-queue-type": "classic"}}
    )
    assert criada.status in (201, 204), criada.text()
    ligada = rabbit_gestao.post(f"/api/bindings/garms/e/dw.events/q/{fila}", data={"routing_key": "user.location.#"})
    assert ligada.status in (201, 204), ligada.text()
    yield Eventos(rabbit_gestao, fila)
    rabbit_gestao.delete(f"/api/queues/garms/{fila}")


def _localizacao(account_papi, id_utilizador) -> dict:
    prefs = account_papi.get(f"{ACCOUNT_PAPI_URL}/me/preferences", headers=como(id_utilizador)).json()
    return {k: prefs[k] for k in ("localizacaoAtiva", "cidade", "latitude", "longitude")}


# --- SUG-05 na Account PAPI -----------------------------------------------------------------------


def test_SUG05_gps_fica_gravado_arredondado_e_publica_evento(account_papi, conta, eventos):
    resposta = account_papi.put(
        LOCALIZACAO, headers=como(conta), data={"localizacaoAtiva": True, "latitude": 38.71669, "longitude": -9.13915}
    )
    assert resposta.status == 200, resposta.text()
    esperado = {"localizacaoAtiva": True, "cidade": None, "latitude": 38.72, "longitude": -9.14}
    assert resposta.json() == esperado
    assert _localizacao(account_papi, conta) == esperado

    [mensagem] = eventos.esperar("user.location.updated", conta)
    envelope = mensagem["envelope"]
    assert envelope["data"] == esperado
    assert envelope["correlationId"]
    assert mensagem["propriedades"]["delivery_mode"] == 2, "mensagem persistente"


def test_SUG05_cidade_substitui_o_gps_antigo(account_papi, conta):
    account_papi.put(LOCALIZACAO, headers=como(conta), data={"localizacaoAtiva": True, "latitude": 38.72, "longitude": -9.14})
    resposta = account_papi.put(LOCALIZACAO, headers=como(conta), data={"localizacaoAtiva": False, "cidade": "Porto"})
    assert resposta.status == 200, resposta.text()
    assert _localizacao(account_papi, conta) == {"localizacaoAtiva": False, "cidade": "Porto", "latitude": None, "longitude": None}


def test_SUG05_pedidos_invalidos_422_sem_mudar_nada(account_papi, conta, eventos):
    account_papi.put(LOCALIZACAO, headers=como(conta), data=PONTA_DELGADA)
    for corpo, campos in [
        ({"localizacaoAtiva": True}, ["latitude", "longitude"]),
        ({"localizacaoAtiva": False}, ["cidade"]),
        ({"localizacaoAtiva": True, "latitude": 91, "longitude": 0}, ["latitude"]),
    ]:
        resposta = account_papi.put(LOCALIZACAO, headers=como(conta), data=corpo)
        assert resposta.status == 422, f"{corpo}: {resposta.text()}"
        validar_formato_erro(resposta.json())
        assert [c["campo"] for c in resposta.json()["campos"]] == campos
    assert _localizacao(account_papi, conta) == PONTA_DELGADA
    assert len(eventos.esperar("user.location.updated", conta, quantos=2, segundos=1.5)) == 1, "só o PUT válido publica"


def test_SUG05_conta_que_ja_nao_existe_404(account_papi):
    resposta = account_papi.put(LOCALIZACAO, headers=como(2_000_000_000), data=PONTA_DELGADA)
    assert resposta.status == 404, resposta.text()
    assert resposta.json()["codigo"] == "NAO_ENCONTRADO"


# --- EAPI com o token real do Auth0 ---------------------------------------------------------------


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("caminho", ["/api/v1/weather?cidade=Lisboa", "/api/v1/locations?q=Lisboa", "/api/v1/me/location"])
def test_SUG03_SUG04_SUG05_sem_token_401(eapi, caminho):
    pedido = eapi.put if caminho.endswith("location") else eapi.get
    resposta = pedido(caminho, **({"data": PONTA_DELGADA} if caminho.endswith("location") else {}))
    assert resposta.status == 401, resposta.text()
    validar_formato_erro(resposta.json())


def test_SUG04_eapi_procurar_cidades(eapi, token_teste1):
    resposta = eapi.get("/api/v1/locations", headers=_auth(token_teste1), params={"q": "Ponta Delgada"})
    saltar_se_meteo_indisponivel(resposta)
    assert resposta.status == 200, resposta.text()
    cidades = resposta.json()
    assert cidades, "o geocoding do Open-Meteo conhece Ponta Delgada"
    assert all(set(c) == CAMPOS_CIDADE for c in cidades)


def test_SUG04_eapi_pesquisa_curta_422(eapi, token_teste1):
    resposta = eapi.get("/api/v1/locations", headers=_auth(token_teste1), params={"q": "P"})
    assert resposta.status == 422, resposta.text()
    assert resposta.json()["codigo"] == "PESQUISA_CURTA"


def test_SUG03_eapi_previsao_por_coordenadas(eapi, token_teste1):
    resposta = eapi.get("/api/v1/weather", headers=_auth(token_teste1), params={"latitude": 37.74, "longitude": -25.67})
    saltar_se_meteo_indisponivel(resposta)
    assert resposta.status == 200, resposta.text()
    assert set(resposta.json()) == CAMPOS_METEOROLOGIA


def test_SUG05_SUG03_eapi_guardar_cidade_e_try_again_usa_a_guardada(eapi, token_teste1):
    """Grava Ponta Delgada pelo caminho público e pede o /weather sem parâmetros («Try again»).

    Não há forma de repor as coordenadas antigas pela EAPI (não saem para a app), por isso o utilizador de
    teste 1 fica sempre com Ponta Delgada: é também a cidade que os E2E do ecrã Hoje esperam.
    """
    guardada = eapi.put("/api/v1/me/location", headers=_auth(token_teste1), data=PONTA_DELGADA)
    assert guardada.status == 200, guardada.text()
    assert guardada.json() == {"localizacaoAtiva": False, "cidade": "Ponta Delgada"}, "sem coordenadas (NFR-05)"

    vista = eapi.get("/api/v1/me/preferences", headers=_auth(token_teste1)).json()
    assert (vista["localizacaoAtiva"], vista["cidade"]) == (False, "Ponta Delgada")

    previsao = eapi.get("/api/v1/weather", headers=_auth(token_teste1))
    saltar_se_meteo_indisponivel(previsao)
    assert previsao.status == 200, previsao.text()
    assert set(previsao.json()) == CAMPOS_METEOROLOGIA


def test_SUG05_eapi_gps_sem_coordenadas_422(eapi, token_teste1):
    resposta = eapi.put("/api/v1/me/location", headers=_auth(token_teste1), data={"localizacaoAtiva": True})
    assert resposta.status == 422, resposta.text()
    validar_formato_erro(resposta.json())
    assert [c["campo"] for c in resposta.json()["campos"]] == ["latitude", "longitude"]
