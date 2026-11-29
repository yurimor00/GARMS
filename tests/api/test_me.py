"""GET /api/v1/me (ACC-01, ACC-04; SCRUM-107, contracts/openapi.yaml 2.0.3) com um token real do Auth0.

Percorre a cadeia toda: EAPI (token, Redis) → Account PAPI → User SAPI → MySQL, e a Wardrobe PAPI para
os contadores. Enquanto a Wardrobe PAPI não existir no compose e na CI, os contadores vêm a null (e o
pedido demora mais ~2 s, o tempo limite); quando existir, vêm os três números. Os testes aceitam os dois.

Saltados sem as credenciais do utilizador de teste (ver tests/README.md).
"""

import os
import re

from conftest import ACCOUNT_PAPI_URL

CAMPOS_ME = {"idUtilizador", "nome", "email", "fotoPerfilUrl", "dataCriado", "contadores"}
UTC_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")


def _me(eapi, token):
    return eapi.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})


def test_ACC04_me_200_com_o_schema_me(eapi, token_teste1):
    resposta = _me(eapi, token_teste1)
    assert resposta.status == 200, resposta.text()
    me = resposta.json()
    # Conta + contadores, sem authSub (fica entre serviços)
    assert set(me) == CAMPOS_ME
    assert isinstance(me["idUtilizador"], int) and me["idUtilizador"] >= 1
    assert me["email"] == os.environ["TEST_USER1_EMAIL"]
    assert isinstance(me["nome"], str) and 1 <= len(me["nome"]) <= 45
    assert UTC_ISO.match(me["dataCriado"]), me["dataCriado"]


def test_ACC04_me_contadores_null_ou_tres_numeros(eapi, token_teste1):
    # contadores é obrigatório na resposta: null se a Wardrobe PAPI não responder, senão os três números
    contadores = _me(eapi, token_teste1).json()["contadores"]
    if contadores is not None:
        assert set(contadores) == {"pecas", "conjuntos", "usos"}
        assert all(isinstance(v, int) and v >= 0 for v in contadores.values())


def test_ACC04_me_pedidos_seguidos_mesma_conta(eapi, token_teste1):
    # O segundo pedido vem do Redis (sub → idUtilizador) e não cria nada: a mesma conta
    primeiro = _me(eapi, token_teste1).json()
    segundo = _me(eapi, token_teste1).json()
    assert segundo["idUtilizador"] == primeiro["idUtilizador"]


def test_ACC04_me_igual_a_conta_da_account_papi(eapi, token_teste1, account_papi):
    # A EAPI agrega sem alterar a conta: os campos da Conta são os da Account PAPI
    me = _me(eapi, token_teste1).json()
    conta = account_papi.get(f"{ACCOUNT_PAPI_URL}/accounts/{me['idUtilizador']}").json()
    assert {k: v for k, v in me.items() if k != "contadores"} == conta
