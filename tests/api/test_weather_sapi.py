"""Weather SAPI: testes de integração (SCRUM-125, contracts/weather-sapi.yaml 2.0.0).

Correm contra a Weather SAPI do compose, com o Redis e o RabbitMQ reais e o **Open-Meteo real** (a CI tem
internet). Confirmam o que os testes unitários (services/weather-sapi/test) não mostram: a resposta do
fornecedor convertida no formato do contrato, a chave interna, e que o job de 30 em 30 min publica mesmo o
weather.updated no exchange dw.events.

Eventos: o módulo cria uma fila temporária ligada ao dw.events (routing key weather.#) pela API de gestão do
RabbitMQ, lê dela e apaga-a no fim. O weather.updated não tem utilizador (idUtilizador null): procura-se pelo
locationKey de um local aleatório, que nenhum outro teste usa (assim é sempre a primeira publicação desse local).
"""

import json
import random
import time
import uuid

import pytest
from playwright.sync_api import Playwright

from conftest import WEATHER_SAPI_URL, saltar_se_meteo_indisponivel, validar_formato_erro

FORECAST = f"{WEATHER_SAPI_URL}/forecast"
GEOCODING = f"{WEATHER_SAPI_URL}/geocoding"
REFRESH = f"{WEATHER_SAPI_URL}/jobs/refresh-forecasts"
RAIZ = WEATHER_SAPI_URL.removesuffix("/api/v1")
ESTADOS = {"limpo", "nublado", "nevoeiro", "chuva", "neve", "trovoada"}
CAMPOS_METEOROLOGIA = {"temperatura", "estado", "min", "max", "chuva", "atualizadoEm"}
CAMPOS_CIDADE = {"cidade", "pais", "latitude", "longitude"}
PONTA_DELGADA = {"latitude": 37.7412, "longitude": -25.6756}


def validar_meteorologia(corpo: dict) -> None:
    """Formato `Meteorologia` do contrato, com o estado dentro dos 6 (decisão «Seis estados do tempo»)."""
    assert set(corpo) == CAMPOS_METEOROLOGIA, corpo
    for campo in ("temperatura", "min", "max"):
        assert isinstance(corpo[campo], (int, float)), corpo
    assert corpo["min"] <= corpo["max"], corpo
    assert corpo["estado"] in ESTADOS, corpo
    assert isinstance(corpo["chuva"], int) and 0 <= corpo["chuva"] <= 100, corpo
    assert isinstance(corpo["atualizadoEm"], str) and corpo["atualizadoEm"].endswith("Z"), corpo


# --- Eventos (API de gestão do RabbitMQ) -----------------------------------------------------------


@pytest.fixture(scope="module")
def fila_weather(rabbit_gestao):
    fila = f"pytest-weather-{uuid.uuid4().hex[:8]}"
    criada = rabbit_gestao.put(
        f"/api/queues/garms/{fila}", data={"durable": False, "auto_delete": False, "arguments": {"x-queue-type": "classic"}}
    )
    assert criada.status in (201, 204), criada.text()
    ligada = rabbit_gestao.post(f"/api/bindings/garms/e/dw.events/q/{fila}", data={"routing_key": "weather.#"})
    assert ligada.status in (201, 204), ligada.text()
    yield fila
    rabbit_gestao.delete(f"/api/queues/garms/{fila}")


def esperar_weather_updated(rabbit_gestao, fila, location_key, segundos=10.0):
    """Envelopes weather.updated do local indicado (espera até `segundos` que chegue pelo menos um)."""
    fim, encontrados = time.monotonic() + segundos, []
    while True:
        resposta = rabbit_gestao.post(
            f"/api/queues/garms/{fila}/get", data={"count": 100, "ackmode": "ack_requeue_false", "encoding": "auto"}
        )
        assert resposta.ok, resposta.text()
        for mensagem in resposta.json():
            envelope = json.loads(mensagem["payload"])
            if envelope["type"] == "weather.updated" and envelope["data"].get("locationKey") == location_key:
                encontrados.append(envelope)
        if encontrados or time.monotonic() > fim:
            return encontrados
        time.sleep(0.3)


# --- Base ----------------------------------------------------------------------------------------


def test_WEATHERSAPI_health(weather_sapi):
    assert weather_sapi.get(f"{RAIZ}/health").status == 200


@pytest.mark.parametrize("url", [f"{FORECAST}?latitude=37.74&longitude=-25.68", f"{GEOCODING}?q=Lisboa", REFRESH])
def test_WEATHERSAPI_sem_chave_interna_401(playwright: Playwright, chave_interna, url):
    contexto = playwright.request.new_context()
    resposta = contexto.post(url) if url == REFRESH else contexto.get(url)
    assert resposta.status == 401
    validar_formato_erro(resposta.json())
    contexto.dispose()


# --- GET /forecast (SUG-03) ------------------------------------------------------------------------


def test_SUG03_previsao_por_coordenadas_200(weather_sapi):
    resposta = weather_sapi.get(FORECAST, params=PONTA_DELGADA)
    saltar_se_meteo_indisponivel(resposta)
    assert resposta.status == 200, resposta.text()
    validar_meteorologia(resposta.json())


def test_SUG03_segundo_pedido_vem_da_cache_igual(weather_sapi):
    # Mesmo local arredondado a 2 casas (37.74,-25.68): a mesma previsão, com o mesmo atualizadoEm
    resposta = weather_sapi.get(FORECAST, params=PONTA_DELGADA)
    saltar_se_meteo_indisponivel(resposta)
    primeira = resposta.json()
    segunda = weather_sapi.get(FORECAST, params={"latitude": 37.7449, "longitude": -25.6801}).json()
    assert segunda == primeira


def test_SUG03_previsao_por_cidade_200(weather_sapi):
    resposta = weather_sapi.get(FORECAST, params={"cidade": "Ponta Delgada"})
    saltar_se_meteo_indisponivel(resposta)
    assert resposta.status == 200, resposta.text()
    validar_meteorologia(resposta.json())


@pytest.mark.parametrize(
    "params",
    [{}, {"latitude": "37.74"}, {"longitude": "-25.68"}, {"cidade": "   "}, {"cidade": "Xyzzyqwvbnmlk"}],
    ids=["nada", "so-latitude", "so-longitude", "cidade-vazia", "cidade-inexistente"],
)
def test_SUG03_sem_localizacao_422(weather_sapi, params):
    resposta = weather_sapi.get(FORECAST, params=params)
    saltar_se_meteo_indisponivel(resposta)  # a cidade inexistente passa pelo geocoding do Open-Meteo
    assert resposta.status == 422, resposta.text()
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "SEM_LOCALIZACAO"


@pytest.mark.parametrize(
    "params, campos",
    [
        ({"latitude": "91", "longitude": "0"}, {"latitude"}),
        ({"latitude": "0", "longitude": "-181"}, {"longitude"}),
        ({"latitude": "abc", "longitude": "xyz"}, {"latitude", "longitude"}),
    ],
    ids=["latitude-fora", "longitude-fora", "nao-numeros"],
)
def test_SUG03_coordenadas_invalidas_422_validacao(weather_sapi, params, campos):
    resposta = weather_sapi.get(FORECAST, params=params)
    assert resposta.status == 422, resposta.text()
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "VALIDACAO"
    assert {c["campo"] for c in corpo["campos"]} == campos


# --- GET /geocoding (SUG-04) -----------------------------------------------------------------------


def test_SUG04_procurar_cidades_200(weather_sapi):
    resposta = weather_sapi.get(GEOCODING, params={"q": "Ponta Delgada"})
    saltar_se_meteo_indisponivel(resposta)
    assert resposta.status == 200, resposta.text()
    cidades = resposta.json()
    assert 1 <= len(cidades) <= 10
    for cidade in cidades:
        assert set(cidade) == CAMPOS_CIDADE, cidade
    assert any(c["cidade"] == "Ponta Delgada" and c["pais"] == "Portugal" for c in cidades), cidades


def test_SUG04_sem_resultados_lista_vazia(weather_sapi):
    resposta = weather_sapi.get(GEOCODING, params={"q": "Xyzzyqwvbnmlk"})
    saltar_se_meteo_indisponivel(resposta)
    assert resposta.status == 200
    assert resposta.json() == []


@pytest.mark.parametrize("q", ["", "a", "  b  "])
def test_SUG04_pesquisa_curta_422(weather_sapi, q):
    resposta = weather_sapi.get(GEOCODING, params={"q": q})
    assert resposta.status == 422, resposta.text()
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "PESQUISA_CURTA"


# --- POST /jobs/refresh-forecasts (CronJob) --------------------------------------------------------


def test_SUG03_refresh_forecasts_202_e_weather_updated(weather_sapi, rabbit_gestao, fila_weather):
    # Um local aleatório passa a ser seguido pelo GET /forecast; o job publica-o porque é a primeira vez
    latitude, longitude = round(random.uniform(-50, 60), 2), round(random.uniform(-170, 170), 2)
    location_key = f"{latitude:.2f},{longitude:.2f}"
    previsao = weather_sapi.get(FORECAST, params={"latitude": latitude, "longitude": longitude})
    saltar_se_meteo_indisponivel(previsao)
    assert previsao.status == 200, previsao.text()

    resposta = weather_sapi.post(REFRESH, headers={"X-Correlation-Id": f"pytest-refresh-{uuid.uuid4().hex[:8]}"})
    assert resposta.status == 202, resposta.text()
    corpo = resposta.json()
    assert corpo["locais"] >= 1 and 1 <= corpo["alterados"] <= corpo["locais"], corpo

    eventos = esperar_weather_updated(rabbit_gestao, fila_weather, location_key)
    assert len(eventos) == 1, f"esperava 1 weather.updated de {location_key}, chegaram {len(eventos)}"
    envelope = eventos[0]
    assert envelope["idUtilizador"] is None
    assert envelope["version"] == 1
    assert envelope["correlationId"] == resposta.headers["x-correlation-id"]
    dados = dict(envelope["data"])
    assert dados.pop("locationKey") == location_key
    validar_meteorologia(dados)

    # Segunda execução logo a seguir: a previsão não mudou, por isso não sai outro evento desse local
    assert weather_sapi.post(REFRESH).status == 202
    assert esperar_weather_updated(rabbit_gestao, fila_weather, location_key, segundos=2.0) == []
