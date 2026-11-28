"""ACC-01 e resposta NaoAutenticado: todo o /api/v1 exige o access token do Auth0.

Os testes de 401 correm sempre. Os que usam um token real (utilizador de teste 1, aplicação
«GARMS Testes») são saltados se as credenciais não estiverem no ambiente (ver tests/api/conftest.py).
"""

import base64
import json

import pytest

from conftest import AUTH0_AUDIENCE, AUTH0_DOMAIN, validar_formato_erro


def _b64(dados: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(dados).encode()).rstrip(b"=").decode()


def test_ACC01_sem_token_401_nao_autenticado(eapi):
    resposta = eapi.get("/api/v1/me")
    assert resposta.status == 401
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "NAO_AUTENTICADO"
    assert resposta.headers["www-authenticate"].startswith("Bearer")


def test_ACC01_rota_inexistente_sem_token_401(eapi):
    # Não se revela que rotas existem a quem não tem sessão
    resposta = eapi.get("/api/v1/rota-que-nao-existe")
    assert resposta.status == 401
    validar_formato_erro(resposta.json())


@pytest.mark.parametrize(
    "cabecalho",
    ["Bearer", "Bearer nao-e-um-jwt", "Basic dXNlcjpwYXNz"],
    ids=["bearer-vazio", "nao-e-jwt", "basic"],
)
def test_ACC01_cabecalho_authorization_invalido_401(eapi, cabecalho):
    resposta = eapi.get("/api/v1/me", headers={"Authorization": cabecalho})
    assert resposta.status == 401
    assert resposta.json()["codigo"] == "NAO_AUTENTICADO"


def test_ACC01_token_forjado_hs256_401(eapi):
    # Um token com as claims certas mas sem assinatura do Auth0 (HS256) é recusado
    cabecalho = _b64({"alg": "HS256", "typ": "JWT"})
    payload = _b64({"sub": "auth0|forjado", "iss": f"https://{AUTH0_DOMAIN}/", "aud": AUTH0_AUDIENCE})
    resposta = eapi.get("/api/v1/me", headers={"Authorization": f"Bearer {cabecalho}.{payload}.x"})
    assert resposta.status == 401
    assert resposta.json()["codigo"] == "NAO_AUTENTICADO"


def test_ACC01_token_real_passa_a_validacao(eapi, token_teste1):
    """Com um token do Auth0, a EAPI aceita-o e passa à resolução da conta (ACC-01).

    Enquanto a Account PAPI não existir no ambiente, o primeiro pedido de uma conta responde 503;
    com ela, responde 200 (GET /me) ou 404 numa rota que ainda não existe. Nunca 401.
    """
    resposta = eapi.get("/api/v1/me", headers={"Authorization": f"Bearer {token_teste1}"})
    assert resposta.status != 401, resposta.text()
    if resposta.status >= 400:
        validar_formato_erro(resposta.json())
