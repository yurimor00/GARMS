"""Alertas meteorológicos de ponta a ponta (SUG-06, SUG-07, SCRUM-103).

simulador (scripts/simular-alerta.mjs) → webhook da EAPI → Weather SAPI → weather.alert no RabbitMQ → /ws da EAPI
→ faixa «Alerta meteorológico» no topo da app. Ao recarregar a página, a faixa volta (alertas ativos ao ligar).

Só com a API real (na app com dados falsos não há /ws). O próprio teste põe o utilizador de teste 1 em Ponta Delgada
(37.74, -25.67, o local do TOMORROW_LOCAIS) com as notificações ligadas, por PUT /me/location e PUT /me/notifications,
e não depende do estado deixado por outros testes. No fim volta a pôr as notificações como estavam; a localização
fica em Ponta Delgada (o GET /me/preferences não devolve as coordenadas, por isso não dá para a repor).

Precisa, além das credenciais do E2E:
- AUTH0_TEST_CLIENT_ID e AUTH0_TEST_CLIENT_SECRET (fluxo de teste do Auth0, como nos testes de API), para o token
  dos pedidos REST; sem eles, o teste é saltado;
- WEATHER_ALERT_WEBHOOK_SECRET no .env da raiz (o simulador lê-o sozinho) igual ao da EAPI; sem ele, é saltado.

O alerta é enviado para {APP_URL}/api/v1/webhooks/weather-alerts, o mesmo ambiente que o browser está a usar (o
Vite, em local, e o Traefik, no cluster, encaminham /api e /ws para a EAPI). Cada execução usa um alert.id novo,
porque a Weather SAPI ignora durante 24 h o mesmo alerta com a mesma fase e hora de início.
"""

import os
import subprocess
import uuid
from pathlib import Path

import pytest
from playwright.sync_api import APIRequestContext, Page, Playwright, expect

from conftest import APP_URL, AUTH0_DOMAIN, entrar_na_app, esperar_app_pronta, modo_dados_falsos

RAIZ = Path(__file__).resolve().parents[2]
WEBHOOK = f"{APP_URL}/api/v1/webhooks/weather-alerts"
AUTH0_AUDIENCE = os.environ.get("AUTH0_AUDIENCE", "https://garms.pt/api")
CREDENCIAIS_API = ("AUTH0_TEST_CLIENT_ID", "AUTH0_TEST_CLIENT_SECRET", "TEST_USER1_EMAIL", "TEST_USER1_PASSWORD")
PONTA_DELGADA = {"localizacaoAtiva": False, "cidade": "Ponta Delgada", "latitude": 37.74, "longitude": -25.67}


@pytest.fixture(scope="module")
def api_teste1(playwright: Playwright) -> APIRequestContext:
    """Pedidos REST à EAPI (pelo mesmo endereço da app) com o token do utilizador de teste 1."""
    em_falta = [nome for nome in CREDENCIAIS_API if not os.environ.get(nome)]
    if em_falta:
        pytest.skip(f"sem credenciais do Auth0 de teste: {', '.join(em_falta)}")

    auth0 = playwright.request.new_context()
    resposta = auth0.post(
        f"https://{AUTH0_DOMAIN}/oauth/token",
        form={
            "grant_type": "password",
            "client_id": os.environ["AUTH0_TEST_CLIENT_ID"],
            "client_secret": os.environ["AUTH0_TEST_CLIENT_SECRET"],
            "audience": AUTH0_AUDIENCE,
            "username": os.environ["TEST_USER1_EMAIL"],
            "password": os.environ["TEST_USER1_PASSWORD"],
            "scope": "openid",
        },
    )
    # Só o código de estado na mensagem: o corpo pode trazer o token
    assert resposta.ok, f"o Auth0 recusou o login de teste (HTTP {resposta.status})"
    token = resposta.json()["access_token"]
    auth0.dispose()

    contexto = playwright.request.new_context(
        base_url=APP_URL, extra_http_headers={"Authorization": f"Bearer {token}"}
    )
    yield contexto
    contexto.dispose()


def esperar_ligacao_ws(page: Page, frames: list) -> None:
    """Espera que a EAPI aceite a ligação ao /ws (pacote CONNECT do Socket.IO: «40{"sid":…}»)."""
    for _ in range(150):
        if any(isinstance(f, str) and f.startswith("40") for f in frames):
            return
        page.wait_for_timeout(100)
    pytest.fail("a app não ligou ao /ws (token recusado pela EAPI ou /ws não encaminhado para a EAPI)")


def simular(id_alerta: str, tipo: str) -> None:
    resultado = subprocess.run(
        ["node", "scripts/simular-alerta.mjs", "--url", WEBHOOK, "--id", id_alerta, "--tipo", tipo],
        cwd=RAIZ,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
    )
    if resultado.returncode == 2:
        pytest.skip(f"simulador sem configuração: {resultado.stderr.strip()}")
    assert resultado.returncode == 0, f"o webhook não aceitou o alerta {tipo}: {resultado.stdout} {resultado.stderr}"


def test_SUG06_alerta_simulado_aparece_e_END_tira_a_faixa(pagina_vazia: Page, api_teste1: APIRequestContext):
    page = pagina_vazia
    frames: list = []

    def ao_abrir_websocket(ws) -> None:
        if "/ws" in ws.url:
            ws.on("framereceived", lambda payload: frames.append(payload))

    page.on("websocket", ao_abrir_websocket)

    entrar_na_app(page, "/wardrobe")
    if modo_dados_falsos(page):
        pytest.skip("só com a API real: com os dados falsos a app não liga ao /ws")

    antes = api_teste1.get("/api/v1/me/preferences")
    assert antes.ok, f"GET /me/preferences: HTTP {antes.status}"
    notificacoes_antes = antes.json()["notificacoesAtivas"]

    assert api_teste1.put("/api/v1/me/location", data=PONTA_DELGADA).ok
    assert api_teste1.put("/api/v1/me/notifications", data={"notificacoesAtivas": True}).ok
    try:
        esperar_ligacao_ws(page, frames)
        id_alerta = f"garms-e2e-{uuid.uuid4().hex[:12]}"
        faixa = page.get_by_role("region", name="Alertas meteorológicos")
        alerta = faixa.get_by_role("alert").filter(has_text="Chuva forte")

        simular(id_alerta, "START")
        expect(alerta).to_have_count(1)
        expect(alerta).to_contain_text("Alerta meteorológico")
        expect(alerta).to_contain_text("Chuva forte prevista em Ponta Delgada")

        # Decisão «Alertas ativos guardados no Redis»: ao recarregar, a EAPI volta a mandar o alerta ainda ativo
        # (GET /alerts/active da Weather SAPI) logo que a app liga ao /ws
        frames.clear()
        page.reload()
        esperar_app_pronta(page)
        esperar_ligacao_ws(page, frames)
        expect(alerta).to_have_count(1)

        simular(id_alerta, "END")
        expect(alerta).to_have_count(0)
    finally:
        api_teste1.put("/api/v1/me/notifications", data={"notificacoesAtivas": notificacoes_antes})
