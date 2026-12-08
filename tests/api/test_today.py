"""Ecrã Hoje (SCRUM-128): GET /today (SUG-01) pela EAPI, com um token real do Auth0 e os serviços reais.

contracts/openapi.yaml 2.0.8. Decisão «Today sem Recommendation Service» (Obsidian): cada parte falha sozinha
(regra 7). A meteorologia vem da Weather SAPI (Open-Meteo real), a sugestão é sempre null (o Recommendation
Service ficou fora da entrega) e proximosEventos é sempre [] (não há Planner PAPI).

Os casos de falha do tempo (meteorologia = null) e da Account PAPI estão nos unitários
(services/eapi/test/hoje.test.js), com serviços falsos.
"""

import pytest

from conftest import validar_formato_erro

CAMPOS_HOJE = {"meteorologia", "sugestao", "proximosEventos"}
CAMPOS_METEOROLOGIA = {"temperatura", "estado", "min", "max", "chuva", "atualizadoEm"}
PONTA_DELGADA = {"localizacaoAtiva": False, "cidade": "Ponta Delgada", "latitude": 37.74, "longitude": -25.67}


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _validar_hoje(resposta) -> dict:
    """200 com o schema Hoje; salta se o Open-Meteo não respondeu (meteorologia = null, como manda o contrato)."""
    assert resposta.status == 200, resposta.text()
    hoje = resposta.json()
    assert set(hoje) == CAMPOS_HOJE
    assert hoje["sugestao"] is None, "sem Recommendation Service, a sugestão é sempre null"
    assert hoje["proximosEventos"] == [], "sem Planner PAPI, não há próximos eventos"
    if hoje["meteorologia"] is None:
        pytest.skip("o Open-Meteo não respondeu: meteorologia = null (regra 7), não dá para confirmar a previsão")
    assert set(hoje["meteorologia"]) == CAMPOS_METEOROLOGIA
    return hoje


def test_SUG01_sem_token_401(eapi):
    resposta = eapi.get("/api/v1/today")
    assert resposta.status == 401, resposta.text()
    validar_formato_erro(resposta.json())


def test_SUG01_por_coordenadas(eapi, token_teste1):
    resposta = eapi.get("/api/v1/today", headers=_auth(token_teste1), params={"latitude": 37.74, "longitude": -25.67})
    _validar_hoje(resposta)


def test_SUG01_sem_parametros_usa_a_localizacao_guardada(eapi, token_teste1):
    """O utilizador de teste 1 fica sempre com Ponta Delgada (como em test_localizacao_meteorologia.py)."""
    guardada = eapi.put("/api/v1/me/location", headers=_auth(token_teste1), data=PONTA_DELGADA)
    assert guardada.status == 200, guardada.text()
    _validar_hoje(eapi.get("/api/v1/today", headers=_auth(token_teste1)))


def test_SUG01_coordenadas_fora_do_intervalo_422(eapi, token_teste1):
    resposta = eapi.get("/api/v1/today", headers=_auth(token_teste1), params={"latitude": 91, "longitude": 0})
    assert resposta.status == 422, resposta.text()
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "VALIDACAO"


def test_SUG01_cidade_que_nao_existe_422_sem_localizacao(eapi, token_teste1):
    """Cidade não encontrada é erro do pedido («Escolher cidade»), não «Meteorologia indisponível»."""
    resposta = eapi.get("/api/v1/today", headers=_auth(token_teste1), params={"cidade": "Xqzwvbnmlkj"})
    if resposta.status == 200 and resposta.json()["meteorologia"] is None:
        pytest.skip("o geocoding do Open-Meteo não respondeu: não dá para confirmar o 422")
    assert resposta.status == 422, resposta.text()
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "SEM_LOCALIZACAO"
