"""Configuração comum dos testes de API (pytest + Playwright APIRequestContext).

Os testes chamam a EAPI a correr (no compose, no cluster ou em `npm run dev:eapi`).
Endereço em EAPI_URL (por omissão http://localhost:3000).
"""

import os

import pytest
from playwright.sync_api import APIRequestContext, Playwright

EAPI_URL = os.environ.get("EAPI_URL", "http://localhost:3000")

# Fluxo de teste do Auth0 (aplicação «GARMS Testes», grant Password): token real de um utilizador
# de teste, validado pela EAPI como outro qualquer. Nunca se desliga a validação do token.
AUTH0_DOMAIN = os.environ.get("AUTH0_DOMAIN", "login.garms.pt")
AUTH0_AUDIENCE = os.environ.get("AUTH0_AUDIENCE", "https://garms.pt/api")
CREDENCIAIS_TESTE = ("AUTH0_TEST_CLIENT_ID", "AUTH0_TEST_CLIENT_SECRET", "TEST_USER1_EMAIL", "TEST_USER1_PASSWORD")


@pytest.fixture(scope="session")
def eapi(playwright: Playwright) -> APIRequestContext:
    """Cliente HTTP para a EAPI (não abre browser nenhum)."""
    contexto = playwright.request.new_context(base_url=EAPI_URL)
    yield contexto
    contexto.dispose()


@pytest.fixture(scope="session")
def token_teste1(playwright: Playwright) -> str:
    """Access token do utilizador de teste 1. Sem as credenciais no ambiente, o teste é saltado."""
    em_falta = [nome for nome in CREDENCIAIS_TESTE if not os.environ.get(nome)]
    if em_falta:
        pytest.skip(f"sem credenciais do Auth0 de teste: {', '.join(em_falta)}")

    contexto = playwright.request.new_context()
    resposta = contexto.post(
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
    contexto.dispose()
    return token


def validar_formato_erro(corpo: dict) -> None:
    """Formato `Erro` dos contratos: { codigo, mensagem, campos? }, com codigo em MAIÚSCULAS."""
    assert set(corpo) <= {"codigo", "mensagem", "campos"}, f"campos a mais no Erro: {corpo}"
    assert isinstance(corpo.get("codigo"), str) and corpo["codigo"].isupper()
    assert isinstance(corpo.get("mensagem"), str) and corpo["mensagem"]
