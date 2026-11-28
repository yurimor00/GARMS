"""User SAPI: testes de integração com o MySQL real (SCRUM-105, contracts/user-sapi.yaml 2.0.1).

Os testes unitários (services/user-sapi/test) usam um MySQL falso. Estes confirmam o que só a BD
verdadeira mostra: os índices únicos (erro 1062 → 409), os DEFAULT das preferências, as permissões
do utilizador garms_user_sapi e as datas em UTC.

Limpeza: cada teste usa um authSub aleatório, por isso não chocam entre si. As linhas ficam na BD
até existir DELETE /users/{id} (SCRUM-99); na CI a BD é apagada no fim (docker compose down -v).
"""

import re
import uuid

import pytest

from conftest import USER_SAPI_URL, validar_formato_erro

USERS = f"{USER_SAPI_URL}/users"
RAIZ = USER_SAPI_URL.removesuffix("/api/v1")
CAMPOS_REGISTO = {"idUtilizador", "authSub", "nome", "email", "fotoPerfil", "dataCriado"}
UTC_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")


def novo_utilizador() -> dict:
    """Dados de um utilizador que não existe na BD (authSub e email aleatórios)."""
    aleatorio = uuid.uuid4().hex[:12]
    return {"authSub": f"teste|pytest-{aleatorio}", "nome": "Teste Pytest", "email": f"pytest-{aleatorio}@teste.garms.pt"}


@pytest.fixture
def criado(user_sapi) -> dict:
    """Um utilizador acabado de criar com POST /users."""
    resposta = user_sapi.post(USERS, data=novo_utilizador())
    assert resposta.status == 201, resposta.text()
    return resposta.json()


def test_USERSAPI_health_com_mysql_ligado(user_sapi):
    resposta = user_sapi.get(f"{RAIZ}/health")
    assert resposta.status == 200, resposta.text()
    assert resposta.json()["dependencias"] == {"mysql": "ok"}


def test_ACC01_sem_chave_interna_401(playwright):
    contexto = playwright.request.new_context()
    resposta = contexto.get(USERS, params={"authSub": "qualquer"})
    corpo = resposta.json()
    contexto.dispose()
    assert resposta.status == 401
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "NAO_AUTORIZADO"


def test_ACC01_procurar_authsub_inexistente_404(user_sapi):
    resposta = user_sapi.get(USERS, params={"authSub": novo_utilizador()["authSub"]})
    assert resposta.status == 404
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "NAO_ENCONTRADO"


def test_ACC01_criar_utilizador_201_com_utilizador_registo(user_sapi):
    dados = novo_utilizador()
    resposta = user_sapi.post(USERS, data=dados)
    assert resposta.status == 201, resposta.text()
    corpo = resposta.json()
    assert set(corpo) == CAMPOS_REGISTO
    assert {k: corpo[k] for k in dados} == dados
    assert isinstance(corpo["idUtilizador"], int) and corpo["idUtilizador"] >= 1
    assert corpo["fotoPerfil"] is None
    # Instantes em UTC (convenção da BD e timezone 'Z' da ligação)
    assert UTC_ISO.match(corpo["dataCriado"]), corpo["dataCriado"]


def test_ACC01_criado_aparece_por_authsub_e_por_id(user_sapi, criado):
    por_authsub = user_sapi.get(USERS, params={"authSub": criado["authSub"]})
    assert por_authsub.status == 200
    assert por_authsub.json() == criado

    por_id = user_sapi.get(f"{USERS}/{criado['idUtilizador']}")
    assert por_id.status == 200
    assert por_id.json() == criado


def test_ACC01_criar_utilizador_repetido_authsub_409(user_sapi, criado):
    # Mesmo authSub, outro email: o índice uq_utilizador_authsub recusa (pedidos simultâneos do mesmo login)
    repetido = {**novo_utilizador(), "authSub": criado["authSub"]}
    resposta = user_sapi.post(USERS, data=repetido)
    assert resposta.status == 409
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "EMAIL_JA_REGISTADO"


def test_ACC01_criar_utilizador_repetido_email_409(user_sapi, criado):
    # Mesmo email, outro authSub: outro método de login com o mesmo email (índice uq_utilizador_email)
    repetido = {**novo_utilizador(), "email": criado["email"]}
    resposta = user_sapi.post(USERS, data=repetido)
    assert resposta.status == 409
    assert resposta.json()["codigo"] == "EMAIL_JA_REGISTADO"


def test_ACC01_409_nao_deixa_nada_a_meio(user_sapi, criado):
    # Depois de um 409, o utilizador original continua igual e não aparece nenhum outro com o authSub novo
    tentativa = {**novo_utilizador(), "email": criado["email"]}
    assert user_sapi.post(USERS, data=tentativa).status == 409
    assert user_sapi.get(USERS, params={"authSub": tentativa["authSub"]}).status == 404
    assert user_sapi.get(f"{USERS}/{criado['idUtilizador']}").json() == criado


def test_ACC01_criar_com_campos_invalidos_422(user_sapi):
    resposta = user_sapi.post(USERS, data={"nome": "x" * 46, "email": "nao-e-email"})
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "VALIDACAO"
    assert [c["campo"] for c in corpo["campos"]] == ["authSub", "nome", "email"]


def test_ACC01_procurar_sem_authsub_422(user_sapi):
    resposta = user_sapi.get(USERS)
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["campos"] == [{"campo": "authSub", "erro": "obrigatório"}]


def test_ACC04_obter_id_inexistente_404(user_sapi):
    # Um id muito alto que nunca é criado nos testes
    resposta = user_sapi.get(f"{USERS}/2147483647")
    assert resposta.status == 404
    assert resposta.json()["codigo"] == "NAO_ENCONTRADO"


@pytest.mark.parametrize("id_invalido", ["abc", "0", "7.5"])
def test_ACC04_obter_id_invalido_422(user_sapi, id_invalido):
    resposta = user_sapi.get(f"{USERS}/{id_invalido}")
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["campos"][0]["campo"] == "idUtilizador"
