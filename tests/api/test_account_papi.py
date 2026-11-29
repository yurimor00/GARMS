"""Account PAPI: testes de integração com a User SAPI e o MySQL reais (SCRUM-106, contracts/account-papi.yaml 2.0.1).

Os testes unitários (services/account-papi/test) usam uma User SAPI falsa. Estes confirmam a cadeia
verdadeira Account PAPI → User SAPI → MySQL: o formato `Conta`, a idempotência do POST /accounts,
o 409 de um email de outra conta e, sobretudo, a corrida de vários pedidos simultâneos do mesmo login
(que só o índice único do MySQL consegue resolver).

Limpeza: authSub e email aleatórios em cada teste; as contas ficam na BD até existir DELETE (SCRUM-99).
"""

import json
import os
import re
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor

from conftest import ACCOUNT_PAPI_URL, USER_SAPI_URL, validar_formato_erro

ACCOUNTS = f"{ACCOUNT_PAPI_URL}/accounts"
RAIZ = ACCOUNT_PAPI_URL.removesuffix("/api/v1")
CAMPOS_CONTA = {"idUtilizador", "nome", "email", "fotoPerfilUrl", "dataCriado"}
UTC_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")
PEDIDOS_SIMULTANEOS = 8


def nova_conta() -> dict:
    """Dados de um utilizador do Auth0 que ainda não tem conta (authSub e email aleatórios)."""
    aleatorio = uuid.uuid4().hex[:12]
    return {"authSub": f"teste|pytest-{aleatorio}", "nome": "Teste Pytest", "email": f"pytest-{aleatorio}@teste.garms.pt"}


def test_ACCPAPI_health(account_papi):
    resposta = account_papi.get(f"{RAIZ}/health")
    assert resposta.status == 200, resposta.text()
    assert resposta.json()["dependencias"] == {}


def test_ACC01_sem_chave_interna_401(playwright):
    contexto = playwright.request.new_context()
    resposta = contexto.post(ACCOUNTS, data=nova_conta())
    corpo = resposta.json()
    contexto.dispose()
    assert resposta.status == 401
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "NAO_AUTORIZADO"


def test_ACC01_primeiro_login_201_com_conta(account_papi):
    dados = nova_conta()
    resposta = account_papi.post(ACCOUNTS, data=dados)
    assert resposta.status == 201, resposta.text()
    conta = resposta.json()
    # Conta do contrato: sem authSub (fica entre serviços) e sem a foto por agora
    assert set(conta) == CAMPOS_CONTA
    assert conta["nome"] == dados["nome"] and conta["email"] == dados["email"]
    assert conta["fotoPerfilUrl"] is None
    assert UTC_ISO.match(conta["dataCriado"]), conta["dataCriado"]


def test_ACC01_idempotente_segundo_pedido_200_mesma_conta(account_papi):
    dados = nova_conta()
    primeiro = account_papi.post(ACCOUNTS, data=dados)
    segundo = account_papi.post(ACCOUNTS, data=dados)
    assert (primeiro.status, segundo.status) == (201, 200)
    assert segundo.json() == primeiro.json()


def test_ACC01_conta_criada_existe_na_user_sapi(account_papi, user_sapi):
    # A Account PAPI não tem BD: a conta tem de estar na User SAPI, com o authSub do token
    dados = nova_conta()
    conta = account_papi.post(ACCOUNTS, data=dados).json()
    registo = user_sapi.get(f"{USER_SAPI_URL}/users", params={"authSub": dados["authSub"]})
    assert registo.status == 200
    assert registo.json()["idUtilizador"] == conta["idUtilizador"]


def test_ACC01_email_de_outra_conta_409(account_papi):
    # Mesmo email com outro authSub: outro método de login (ex.: Google depois de email/password)
    original = nova_conta()
    assert account_papi.post(ACCOUNTS, data=original).status == 201
    outro_login = {**nova_conta(), "email": original["email"]}
    resposta = account_papi.post(ACCOUNTS, data=outro_login)
    assert resposta.status == 409
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "EMAIL_JA_REGISTADO"


def _post_direto(dados: dict) -> tuple[int, dict]:
    """POST /accounts com a biblioteca padrão: o Playwright síncrono não pode ser usado em várias threads."""
    pedido = urllib.request.Request(
        ACCOUNTS,
        data=json.dumps(dados).encode(),
        method="POST",
        headers={"Content-Type": "application/json", "X-Internal-Api-Key": os.environ["INTERNAL_API_KEY"]},
    )
    try:
        with urllib.request.urlopen(pedido, timeout=10) as resposta:
            return resposta.status, json.loads(resposta.read())
    except urllib.error.HTTPError as erro:
        return erro.code, json.loads(erro.read())


def test_ACC01_pedidos_simultaneos_do_mesmo_login_uma_so_conta(chave_interna):
    """Logo a seguir ao login, a app faz vários pedidos ao mesmo tempo e todos chegam ao POST /accounts.

    Todos têm de receber a MESMA conta: exatamente um 201 e o resto 200, nunca um 409.
    Os que perdem a corrida recebem 409 da User SAPI (índice único) e a Account PAPI volta a procurar.
    """
    dados = nova_conta()
    with ThreadPoolExecutor(max_workers=PEDIDOS_SIMULTANEOS) as threads:
        resultados = list(threads.map(lambda _: _post_direto(dados), range(PEDIDOS_SIMULTANEOS)))

    estados = sorted(estado for estado, _ in resultados)
    assert estados.count(201) == 1, estados
    assert estados.count(200) == PEDIDOS_SIMULTANEOS - 1, estados
    assert len({corpo["idUtilizador"] for _, corpo in resultados}) == 1


def test_ACC01_dados_invalidos_422(account_papi):
    resposta = account_papi.post(ACCOUNTS, data={"nome": "x" * 46, "email": "nao-e-email"})
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "VALIDACAO"
    assert [c["campo"] for c in corpo["campos"]] == ["authSub", "nome", "email"]


def test_ACC04_obter_conta_200(account_papi):
    conta = account_papi.post(ACCOUNTS, data=nova_conta()).json()
    resposta = account_papi.get(f"{ACCOUNTS}/{conta['idUtilizador']}")
    assert resposta.status == 200
    assert resposta.json() == conta


def test_ACC04_obter_conta_inexistente_404(account_papi):
    resposta = account_papi.get(f"{ACCOUNTS}/2147483647")
    assert resposta.status == 404
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "NAO_ENCONTRADO"


def test_ACC04_obter_conta_id_invalido_422(account_papi):
    resposta = account_papi.get(f"{ACCOUNTS}/abc")
    assert resposta.status == 422
    assert resposta.json()["campos"][0]["campo"] == "idUtilizador"
