"""Alertas meteorológicos (SCRUM-103, SUG-07 e SUG-06): webhook da EAPI, POST /alerts e GET /alerts/active da Weather SAPI.

Caminho testado: alerta assinado como o Tomorrow.io → EAPI (POST /api/v1/webhooks/weather-alerts, 202) →
Weather SAPI (POST /alerts) → weather.alert no exchange dw.events, lido por uma fila temporária pela API de
gestão do RabbitMQ.

Precisa de WEATHER_ALERT_WEBHOOK_SECRET (o mesmo que a EAPI tem): sem ele, só corre o teste do 503
WEBHOOK_INDISPONIVEL. A Weather SAPI tem de ter TOMORROW_LOCAIS com garms-ponta-delgada (o compose já tem).
Cada teste usa um alert.id aleatório, para não ser tomado por repetido (o Redis guarda 24 h).
"""

import hashlib
import hmac
import json
import os
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from conftest import WEATHER_SAPI_URL, validar_formato_erro

WEBHOOK = "/api/v1/webhooks/weather-alerts"
ALERTS = f"{WEATHER_SAPI_URL}/alerts"
SEGREDO = os.environ.get("WEATHER_ALERT_WEBHOOK_SECRET", "")
LOCAL = "garms-ponta-delgada"
LOCATION_KEY = "37.74,-25.67"

precisa_segredo = pytest.mark.skipif(not SEGREDO, reason="sem WEATHER_ALERT_WEBHOOK_SECRET")


def assinatura(segredo: str = SEGREDO, t: int | None = None) -> str:
    """X-Signature como o Tomorrow.io: t={timestamp},sig=HMAC-SHA256(segredo, timestamp) em hex."""
    t = str(int(time.time()) if t is None else t)
    return f"t={t},sig={hmac.new(segredo.encode(), t.encode(), hashlib.sha256).hexdigest()}"


def alerta(alert_id: str, tipo: str = "START", local: str = LOCAL) -> dict:
    return {
        "data": {
            "alert": {"id": alert_id, "name": "Chuva forte (pytest)"},
            "insight": {"id": "heavy-rain"},
            "locations": [{"id": local}],
            "notification": {"type": tipo, "title": "Chuva forte", "description": "Alerta do pytest."},
            "event": {"startTime": "2026-12-09T10:00:00.000Z", "endTime": "2026-12-09T14:00:00.000Z"},
        }
    }


def novo_id() -> str:
    return f"pytest-{uuid.uuid4().hex[:10]}"


@pytest.fixture(scope="module")
def fila_alertas(rabbit_gestao):
    fila = f"pytest-alertas-{uuid.uuid4().hex[:8]}"
    criada = rabbit_gestao.put(
        f"/api/queues/garms/{fila}", data={"durable": False, "auto_delete": False, "arguments": {"x-queue-type": "classic"}}
    )
    assert criada.status in (201, 204), criada.text()
    ligada = rabbit_gestao.post(f"/api/bindings/garms/e/dw.events/q/{fila}", data={"routing_key": "weather.alert"})
    assert ligada.status in (201, 204), ligada.text()
    yield fila
    rabbit_gestao.delete(f"/api/queues/garms/{fila}")


def esperar_alertas(rabbit_gestao, fila, alert_id, segundos=10.0):
    """Envelopes weather.alert com este alertId (espera até `segundos` que chegue pelo menos um)."""
    fim, encontrados = time.monotonic() + segundos, []
    while True:
        resposta = rabbit_gestao.post(
            f"/api/queues/garms/{fila}/get", data={"count": 100, "ackmode": "ack_requeue_false", "encoding": "auto"}
        )
        assert resposta.ok, resposta.text()
        for mensagem in resposta.json():
            envelope = json.loads(mensagem["payload"])
            if envelope["type"] == "weather.alert" and envelope["data"].get("alertId") == alert_id:
                encontrados.append(envelope)
        if encontrados or time.monotonic() > fim:
            return encontrados
        time.sleep(0.3)


# --- EAPI: webhook --------------------------------------------------------------------------------


@pytest.mark.skipif(bool(SEGREDO), reason="só sem segredo configurado")
def test_SUG07_webhook_sem_segredo_503(eapi):
    resposta = eapi.post(WEBHOOK, data=alerta(novo_id()), headers={"X-Signature": assinatura("qualquer")})
    assert resposta.status == 503
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "WEBHOOK_INDISPONIVEL"


@precisa_segredo
def test_SUG07_webhook_202_publica_weather_alert(eapi, rabbit_gestao, fila_alertas):
    alert_id = novo_id()
    resposta = eapi.post(WEBHOOK, data=alerta(alert_id), headers={"X-Signature": assinatura()})
    assert resposta.status == 202, resposta.text()

    eventos = esperar_alertas(rabbit_gestao, fila_alertas, alert_id)
    assert len(eventos) == 1, eventos
    envelope = eventos[0]
    assert envelope["idUtilizador"] is None
    assert envelope["data"] == {
        "alertId": alert_id,
        "locationKey": LOCATION_KEY,
        "fase": "START",
        "titulo": "Chuva forte",
        "descricao": "Alerta do pytest.",
        "inicio": "2026-12-09T10:00:00.000Z",
        "fim": "2026-12-09T14:00:00.000Z",
    }
    assert envelope.get("correlationId"), envelope


@precisa_segredo
@pytest.mark.parametrize(
    "cabecalho",
    [
        pytest.param(None, id="sem-cabecalho"),
        pytest.param("t=1,sig=abc", id="mal-formado"),
        pytest.param("outro-segredo", id="segredo-errado"),
        pytest.param("velha", id="mais-de-5-minutos"),
    ],
)
def test_SUG07_webhook_assinatura_invalida_401(eapi, rabbit_gestao, fila_alertas, cabecalho):
    alert_id = novo_id()
    if cabecalho == "outro-segredo":
        cabecalho = assinatura("outro-segredo")
    elif cabecalho == "velha":
        cabecalho = assinatura(t=int(time.time()) - 600)
    headers = {"X-Signature": cabecalho} if cabecalho else {}
    resposta = eapi.post(WEBHOOK, data=alerta(alert_id), headers=headers)
    assert resposta.status == 401
    validar_formato_erro(resposta.json())
    assert resposta.json()["codigo"] == "ASSINATURA_INVALIDA"
    assert esperar_alertas(rabbit_gestao, fila_alertas, alert_id, segundos=1.5) == []


# --- Weather SAPI: POST /alerts ------------------------------------------------------------------


def test_SUG07_alerts_aceite_e_depois_repetido_ignorado(weather_sapi, rabbit_gestao, fila_alertas):
    alert_id = novo_id()
    primeira = weather_sapi.post(ALERTS, data=alerta(alert_id))
    assert primeira.status == 202, primeira.text()
    assert primeira.json() == {"alertId": alert_id, "estado": "aceite"}

    segunda = weather_sapi.post(ALERTS, data=alerta(alert_id))
    assert segunda.status == 202
    assert segunda.json() == {"alertId": alert_id, "estado": "repetido_ignorado"}
    assert len(esperar_alertas(rabbit_gestao, fila_alertas, alert_id, segundos=3.0)) == 1


def test_SUG07_alerts_start_e_end_com_o_mesmo_alert_id(weather_sapi, rabbit_gestao, fila_alertas):
    alert_id = novo_id()
    assert weather_sapi.post(ALERTS, data=alerta(alert_id, "START")).json()["estado"] == "aceite"
    assert weather_sapi.post(ALERTS, data=alerta(alert_id, "END")).json()["estado"] == "aceite"
    time.sleep(1.0)
    fases = [e["data"]["fase"] for e in esperar_alertas(rabbit_gestao, fila_alertas, alert_id)]
    assert sorted(fases) == ["END", "START"], fases


def test_SUG07_alerts_local_desconhecido_202_sem_evento(weather_sapi, rabbit_gestao, fila_alertas):
    alert_id = novo_id()
    resposta = weather_sapi.post(ALERTS, data=alerta(alert_id, local="local-que-nao-existe"))
    assert resposta.status == 202
    assert resposta.json() == {"alertId": alert_id, "estado": "local_desconhecido"}
    assert esperar_alertas(rabbit_gestao, fila_alertas, alert_id, segundos=1.5) == []


def test_SUG07_alerts_corpo_invalido_422(weather_sapi):
    resposta = weather_sapi.post(ALERTS, data={"data": {"alert": {}}})
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "VALIDACAO"
    assert {c["campo"] for c in corpo["campos"]} == {"data.alert.id", "data.notification.type", "data.locations"}


# --- Weather SAPI: alertas ativos (SUG-06, decisão «Alertas ativos guardados no Redis») ------------

ATIVOS = f"{WEATHER_SAPI_URL}/alerts/active"


def alerta_a_decorrer(alert_id: str, tipo: str = "START") -> dict:
    """Alerta que começou há 1 h e acaba daqui a 2 h (o fim no futuro faz que fique guardado como ativo)."""
    agora = datetime.now(timezone.utc)
    corpo = alerta(alert_id, tipo)
    corpo["data"]["event"] = {
        "startTime": (agora - timedelta(hours=1)).isoformat().replace("+00:00", "Z"),
        "endTime": (agora + timedelta(hours=2)).isoformat().replace("+00:00", "Z"),
    }
    return corpo


def ids_ativos(weather_sapi, latitude=37.74, longitude=-25.67) -> list[str]:
    resposta = weather_sapi.get(ATIVOS, params={"latitude": latitude, "longitude": longitude})
    assert resposta.status == 200, resposta.text()
    return [a["alertId"] for a in resposta.json()]


def test_SUG06_alerts_active_guarda_o_start_e_o_end_apaga(weather_sapi):
    alert_id = novo_id()
    assert weather_sapi.post(ALERTS, data=alerta_a_decorrer(alert_id)).json()["estado"] == "aceite"

    resposta = weather_sapi.get(ATIVOS, params={"latitude": 37.7412, "longitude": -25.6716})
    assert resposta.status == 200, resposta.text()
    [ativo] = [a for a in resposta.json() if a["alertId"] == alert_id]
    assert ativo["fase"] == "START"
    assert set(ativo) == {"alertId", "fase", "titulo", "descricao", "inicio", "fim"}, "sem locationKey nem expiraEm"

    assert weather_sapi.post(ALERTS, data=alerta_a_decorrer(alert_id, "END")).json()["estado"] == "aceite"
    assert alert_id not in ids_ativos(weather_sapi)


def test_SUG06_alerts_active_noutro_local_nao_aparece(weather_sapi):
    alert_id = novo_id()
    weather_sapi.post(ALERTS, data=alerta_a_decorrer(alert_id))
    assert alert_id not in ids_ativos(weather_sapi, 38.72, -9.14)
    weather_sapi.post(ALERTS, data=alerta_a_decorrer(alert_id, "END"))


def test_SUG06_alerts_active_com_o_fim_ja_passado_nao_fica(weather_sapi):
    alert_id = novo_id()
    # O alerta() tem o fim fixo a 09/12/2026 às 14:00 UTC
    weather_sapi.post(ALERTS, data=alerta(alert_id))
    if datetime.now(timezone.utc) > datetime(2026, 12, 9, 14, tzinfo=timezone.utc):
        assert alert_id not in ids_ativos(weather_sapi)


def test_SUG06_alerts_active_sem_coordenadas_422(weather_sapi):
    resposta = weather_sapi.get(ATIVOS, params={"latitude": 91})
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "VALIDACAO"
    assert [c["campo"] for c in corpo["campos"]] == ["latitude", "longitude"]
