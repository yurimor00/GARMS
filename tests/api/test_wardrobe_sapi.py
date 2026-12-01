"""Wardrobe SAPI: testes de integração com o MySQL real (SCRUM-119, contracts/wardrobe-sapi.yaml).

Os testes unitários (services/wardrobe-sapi/test) usam um MySQL falso. Estes confirmam o que só a BD
verdadeira mostra: a paginação com LIMIT/OFFSET em prepared statements, o SET das estações, as chaves
estrangeiras (categoria/etiqueta inexistente → 422 sem deixar nada a meio), a posse (404), as
permissões do utilizador garms_wardrobe_sapi, os seeds do catálogo e as datas em UTC.

Utilizadores: cada módulo cria dois utilizadores novos pela User SAPI (a Peca tem chave estrangeira
para Utilizador), por isso os testes não chocam com outros dados. As linhas ficam na BD até existir
DELETE /users/{id} (SCRUM-99); na CI a BD é apagada no fim (docker compose down -v).

As fotos ainda são provisórias (SCRUM-120): fotoUrl no domínio .invalid e miniaturaUrl = null.
"""

import re
import uuid

import pytest

from conftest import USER_SAPI_URL, WARDROBE_SAPI_URL, validar_formato_erro

PIECES = f"{WARDROBE_SAPI_URL}/pieces"
RAIZ = WARDROBE_SAPI_URL.removesuffix("/api/v1")
UTC_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")

CAMPOS_RESUMO = {"idPeca", "nome", "categoria", "estacao", "corNome", "corCodigo", "miniaturaUrl", "favorita"}
CAMPOS_REGISTO = CAMPOS_RESUMO | {
    "fotoUrl",
    "estadoFoto",
    "etiquetasMeteo",
    "dataCriado",
    "usos",
    "idUtilizador",
    "foto",
    "eliminadaData",
}


def criar_utilizador(user_sapi) -> int:
    aleatorio = uuid.uuid4().hex[:12]
    resposta = user_sapi.post(
        f"{USER_SAPI_URL}/users",
        data={"authSub": f"teste|wardrobe-{aleatorio}", "nome": "Teste Wardrobe", "email": f"wardrobe-{aleatorio}@teste.garms.pt"},
    )
    assert resposta.status == 201, resposta.text()
    return resposta.json()["idUtilizador"]


@pytest.fixture(scope="module")
def dono(user_sapi) -> int:
    """idUtilizador de um utilizador novo, dono das peças dos testes."""
    return criar_utilizador(user_sapi)


@pytest.fixture(scope="module")
def outro(user_sapi) -> int:
    """idUtilizador de outra pessoa, para os testes de posse (NFR-05)."""
    return criar_utilizador(user_sapi)


@pytest.fixture(scope="module")
def catalogo(wardrobe_sapi) -> dict:
    resposta = wardrobe_sapi.get(f"{WARDROBE_SAPI_URL}/catalog")
    assert resposta.status == 200, resposta.text()
    return resposta.json()


def id_categoria(catalogo: dict, nome: str) -> int:
    return next(c["idCategoria"] for c in catalogo["categorias"] if c["nome"] == nome)


def id_etiqueta(catalogo: dict, codigo: str) -> int:
    return next(e["idEtiquetaMeteorologica"] for e in catalogo["etiquetasMeteo"] if e["codigo"] == codigo)


def dados_peca(id_utilizador: int, catalogo: dict, **outros) -> dict:
    return {
        "idUtilizador": id_utilizador,
        "foto": f"pecas/{id_utilizador}/{uuid.uuid4().hex[:8]}.jpg",
        "nome": "Casaco impermeável",
        "idCategoria": id_categoria(catalogo, "Casacos"),
        "estacao": ["inverno", "outono"],
        "corNome": "azul-marinho",
        "corCodigo": "#1e3a8a",
        "etiquetasMeteo": [id_etiqueta(catalogo, "impermeavel"), id_etiqueta(catalogo, "frio")],
        **outros,
    }


def criar_peca(wardrobe_sapi, id_utilizador: int, catalogo: dict, **outros) -> dict:
    resposta = wardrobe_sapi.post(PIECES, data=dados_peca(id_utilizador, catalogo, **outros))
    assert resposta.status == 201, resposta.text()
    return resposta.json()


def listar(wardrobe_sapi, id_utilizador: int, **filtros):
    return wardrobe_sapi.get(PIECES, params={"idUtilizador": id_utilizador, **filtros})


# --- Base ---------------------------------------------------------------------------------------


def test_WARDROBESAPI_health_com_mysql_ligado(wardrobe_sapi):
    resposta = wardrobe_sapi.get(f"{RAIZ}/health")
    assert resposta.status == 200, resposta.text()
    assert resposta.json()["dependencias"] == {"mysql": "ok"}


def test_WARDROBESAPI_sem_chave_interna_401(playwright):
    contexto = playwright.request.new_context()
    resposta = contexto.get(f"{WARDROBE_SAPI_URL}/catalog")
    corpo = resposta.json()
    contexto.dispose()
    assert resposta.status == 401
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "NAO_AUTORIZADO"


# --- Catálogo (WDB-02) --------------------------------------------------------------------------


def test_WDB02_catalogo_com_os_seeds(catalogo):
    assert set(catalogo) == {"categorias", "estacoes", "estilos", "etiquetasMeteo"}
    assert [c["nome"] for c in catalogo["categorias"]] == ["Partes de cima", "Partes de baixo", "Casacos", "Vestidos", "Calçado"]
    assert catalogo["estacoes"] == ["primavera", "verao", "outono", "inverno"]
    assert catalogo["estilos"] == ["casual", "minimalista", "classico", "elegante", "desportivo", "streetwear", "boho"]
    codigos = [e["codigo"] for e in catalogo["etiquetasMeteo"]]
    assert codigos == ["frio", "fresco", "ameno", "quente", "muito_quente", "impermeavel", "corta_vento", "respiravel", "isolante"]
    assert {e["grupo"] for e in catalogo["etiquetasMeteo"]} == {"temperatura", "condicao"}


# --- Criar e obter (ADD-02, WDB-03) -------------------------------------------------------------


def test_ADD02_criar_peca_201_com_peca_registo(wardrobe_sapi, dono, catalogo):
    dados = dados_peca(dono, catalogo)
    resposta = wardrobe_sapi.post(PIECES, data=dados)
    assert resposta.status == 201, resposta.text()
    peca = resposta.json()

    assert set(peca) == CAMPOS_REGISTO
    assert peca["idUtilizador"] == dono
    assert peca["foto"] == dados["foto"]
    assert peca["categoria"] == {"idCategoria": dados["idCategoria"], "nome": "Casacos"}
    # Estações pela ordem do SET e cor em maiúsculas, como ficaram na BD
    assert peca["estacao"] == ["outono", "inverno"]
    assert peca["corCodigo"] == "#1E3A8A"
    assert sorted(e["codigo"] for e in peca["etiquetasMeteo"]) == ["frio", "impermeavel"]
    assert peca["favorita"] is False
    assert peca["estadoFoto"] == "pendente"
    assert peca["eliminadaData"] is None
    assert peca["usos"] == 0
    assert UTC_ISO.match(peca["dataCriado"]), peca["dataCriado"]
    # Fotos provisórias até ao SCRUM-120
    assert peca["fotoUrl"].startswith("https://fotos.invalid/")
    assert peca["miniaturaUrl"] is None


def test_WDB03_obter_devolve_o_mesmo_que_o_post(wardrobe_sapi, dono, catalogo):
    criada = criar_peca(wardrobe_sapi, dono, catalogo)
    resposta = wardrobe_sapi.get(f"{PIECES}/{criada['idPeca']}", params={"idUtilizador": dono})
    assert resposta.status == 200
    assert resposta.json() == criada


def test_ADD02_sem_etiquetas(wardrobe_sapi, dono, catalogo):
    peca = criar_peca(wardrobe_sapi, dono, catalogo, etiquetasMeteo=[])
    assert peca["etiquetasMeteo"] == []


def test_ADD02_foto_de_outro_utilizador_404_FOTO_INVALIDA(wardrobe_sapi, dono, outro, catalogo):
    resposta = wardrobe_sapi.post(PIECES, data=dados_peca(dono, catalogo, foto=f"pecas/{outro}/roubada.jpg"))
    assert resposta.status == 404
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["codigo"] == "FOTO_INVALIDA"


def test_ADD02_categoria_inexistente_422_pela_chave_estrangeira(wardrobe_sapi, dono, catalogo):
    resposta = wardrobe_sapi.post(PIECES, data=dados_peca(dono, catalogo, idCategoria=99999))
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["campos"] == [{"campo": "idCategoria", "erro": "categoria inexistente"}]


def test_ADD02_etiqueta_inexistente_422_sem_deixar_a_peca_gravada(wardrobe_sapi, user_sapi, catalogo):
    # Utilizador só para este teste, para contar as peças sem interferência dos outros testes
    sozinho = criar_utilizador(user_sapi)
    resposta = wardrobe_sapi.post(PIECES, data=dados_peca(sozinho, catalogo, etiquetasMeteo=[99999]))
    assert resposta.status == 422
    assert resposta.json()["campos"] == [{"campo": "etiquetasMeteo", "erro": "etiqueta meteorológica inexistente"}]
    # A transação desfez também o INSERT da Peca
    assert listar(wardrobe_sapi, sozinho).headers["x-total-count"] == "0"


def test_ADD02_campos_invalidos_422(wardrobe_sapi, dono):
    resposta = wardrobe_sapi.post(PIECES, data={"idUtilizador": dono, "nome": "x" * 46, "corCodigo": "azul"})
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert [c["campo"] for c in corpo["campos"]] == ["foto", "nome", "idCategoria", "estacao", "corNome", "corCodigo"]


# --- Listar (WDB-01) ----------------------------------------------------------------------------


@pytest.fixture(scope="module")
def guarda_roupa(wardrobe_sapi, user_sapi, catalogo) -> dict:
    """Utilizador com 3 peças conhecidas (a mais recente é a última criada)."""
    id_utilizador = criar_utilizador(user_sapi)
    pecas = [
        criar_peca(wardrobe_sapi, id_utilizador, catalogo, nome="Casaco impermeável", estacao=["outono", "inverno"]),
        criar_peca(
            wardrobe_sapi,
            id_utilizador,
            catalogo,
            nome="T-shirt 100% algodão",
            idCategoria=id_categoria(catalogo, "Partes de cima"),
            estacao=["verao"],
            corNome="branco",
        ),
        criar_peca(wardrobe_sapi, id_utilizador, catalogo, nome="Casaco de lã", estacao=["inverno"], corNome="cinzento"),
    ]
    return {"idUtilizador": id_utilizador, "pecas": pecas}


def nomes(resposta) -> list:
    return [p["nome"] for p in resposta.json()["items"]]


def test_WDB01_lista_mais_recentes_primeiro_com_x_total_count(wardrobe_sapi, guarda_roupa):
    resposta = listar(wardrobe_sapi, guarda_roupa["idUtilizador"])
    assert resposta.status == 200
    assert resposta.headers["x-total-count"] == "3"
    assert nomes(resposta) == ["Casaco de lã", "T-shirt 100% algodão", "Casaco impermeável"]
    assert all(set(p) == CAMPOS_RESUMO for p in resposta.json()["items"])


def test_WDB01_paginacao_com_limit_offset_no_mysql_real(wardrobe_sapi, guarda_roupa):
    # Confirma o LIMIT ? OFFSET ? em prepared statements (os números vão como texto, ver pecas.js)
    pagina2 = listar(wardrobe_sapi, guarda_roupa["idUtilizador"], page=2, size=2)
    assert pagina2.status == 200, pagina2.text()
    assert pagina2.headers["x-total-count"] == "3"
    assert nomes(pagina2) == ["Casaco impermeável"]

    alem_do_fim = listar(wardrobe_sapi, guarda_roupa["idUtilizador"], page=5, size=2)
    assert alem_do_fim.json() == {"items": []}
    assert alem_do_fim.headers["x-total-count"] == "3"


def test_WDB01_filtros(wardrobe_sapi, guarda_roupa, catalogo):
    dono_id = guarda_roupa["idUtilizador"]
    assert nomes(listar(wardrobe_sapi, dono_id, q="casaco")) == ["Casaco de lã", "Casaco impermeável"]
    # % procurado tal como está, não como curinga
    assert nomes(listar(wardrobe_sapi, dono_id, q="100%")) == ["T-shirt 100% algodão"]
    assert nomes(listar(wardrobe_sapi, dono_id, estacao="verao")) == ["T-shirt 100% algodão"]
    assert nomes(listar(wardrobe_sapi, dono_id, estacao="inverno")) == ["Casaco de lã", "Casaco impermeável"]
    assert nomes(listar(wardrobe_sapi, dono_id, idCategoria=id_categoria(catalogo, "Partes de cima"))) == ["T-shirt 100% algodão"]
    assert nomes(listar(wardrobe_sapi, dono_id, corNome="cinzento")) == ["Casaco de lã"]
    ids = f"{guarda_roupa['pecas'][0]['idPeca']},{guarda_roupa['pecas'][2]['idPeca']}"
    assert nomes(listar(wardrobe_sapi, dono_id, ids=ids)) == ["Casaco de lã", "Casaco impermeável"]


def test_WDB01_sem_id_utilizador_422(wardrobe_sapi):
    resposta = wardrobe_sapi.get(PIECES)
    assert resposta.status == 422
    corpo = resposta.json()
    validar_formato_erro(corpo)
    assert corpo["campos"][0]["campo"] == "idUtilizador"


# --- Posse (NFR-05) -----------------------------------------------------------------------------


def test_NFR05_peca_de_outra_pessoa_404_e_fora_da_lista(wardrobe_sapi, dono, outro, catalogo):
    peca = criar_peca(wardrobe_sapi, dono, catalogo)

    obter = wardrobe_sapi.get(f"{PIECES}/{peca['idPeca']}", params={"idUtilizador": outro})
    assert obter.status == 404
    assert obter.json()["codigo"] == "NAO_ENCONTRADO"

    alterar = wardrobe_sapi.patch(f"{PIECES}/{peca['idPeca']}", params={"idUtilizador": outro}, data={"nome": "Roubado"})
    assert alterar.status == 404

    lista = listar(wardrobe_sapi, outro, ids=str(peca["idPeca"]))
    assert lista.json() == {"items": []}

    # A peça continua igual para o dono
    assert wardrobe_sapi.get(f"{PIECES}/{peca['idPeca']}", params={"idUtilizador": dono}).json()["nome"] == peca["nome"]


# --- Alterar (WDB-04, WDB-05, WDB-06) -----------------------------------------------------------


def test_WDB04_editar_so_os_campos_enviados_e_trocar_etiquetas(wardrobe_sapi, dono, catalogo):
    peca = criar_peca(wardrobe_sapi, dono, catalogo)
    resposta = wardrobe_sapi.patch(
        f"{PIECES}/{peca['idPeca']}",
        params={"idUtilizador": dono},
        data={"nome": "Casaco de chuva", "estacao": ["primavera"], "etiquetasMeteo": [id_etiqueta(catalogo, "corta_vento")]},
    )
    assert resposta.status == 200, resposta.text()
    alterada = resposta.json()
    assert alterada["nome"] == "Casaco de chuva"
    assert alterada["estacao"] == ["primavera"]
    assert [e["codigo"] for e in alterada["etiquetasMeteo"]] == ["corta_vento"]
    # O resto ficou igual
    assert {k: alterada[k] for k in ("corNome", "corCodigo", "categoria", "foto", "dataCriado")} == {
        k: peca[k] for k in ("corNome", "corCodigo", "categoria", "foto", "dataCriado")
    }


def test_WDB04_foto_nova_volta_a_pendente(wardrobe_sapi, dono, catalogo):
    peca = criar_peca(wardrobe_sapi, dono, catalogo)
    nova = f"pecas/{dono}/nova.jpg"
    resposta = wardrobe_sapi.patch(f"{PIECES}/{peca['idPeca']}", params={"idUtilizador": dono}, data={"foto": nova})
    assert resposta.status == 200
    assert resposta.json()["foto"] == nova
    assert resposta.json()["estadoFoto"] == "pendente"


def test_WDB05_marcar_favorita_e_filtrar(wardrobe_sapi, user_sapi, catalogo):
    id_utilizador = criar_utilizador(user_sapi)
    peca = criar_peca(wardrobe_sapi, id_utilizador, catalogo)
    criar_peca(wardrobe_sapi, id_utilizador, catalogo, nome="Outra")

    resposta = wardrobe_sapi.patch(f"{PIECES}/{peca['idPeca']}", params={"idUtilizador": id_utilizador}, data={"favorita": True})
    assert resposta.json()["favorita"] is True
    favoritas = listar(wardrobe_sapi, id_utilizador, favorita="true")
    assert [p["idPeca"] for p in favoritas.json()["items"]] == [peca["idPeca"]]


def test_WDB06_eliminar_tira_do_catalogo_mas_o_detalhe_continua(wardrobe_sapi, user_sapi, catalogo):
    id_utilizador = criar_utilizador(user_sapi)
    peca = criar_peca(wardrobe_sapi, id_utilizador, catalogo)
    url = f"{PIECES}/{peca['idPeca']}"

    eliminada = wardrobe_sapi.patch(url, params={"idUtilizador": id_utilizador}, data={"eliminadaData": "2026-11-18T12:00:00Z"})
    assert eliminada.status == 200
    assert eliminada.json()["eliminadaData"] == "2026-11-18T12:00:00.000Z"

    assert listar(wardrobe_sapi, id_utilizador).headers["x-total-count"] == "0"
    assert wardrobe_sapi.get(url, params={"idUtilizador": id_utilizador}).status == 200

    # null volta a pôr a peça no catálogo
    reposta = wardrobe_sapi.patch(url, params={"idUtilizador": id_utilizador}, data={"eliminadaData": None})
    assert reposta.json()["eliminadaData"] is None
    assert listar(wardrobe_sapi, id_utilizador).headers["x-total-count"] == "1"


def test_WDB04_categoria_ou_etiqueta_inexistente_422_sem_alterar_nada(wardrobe_sapi, dono, catalogo):
    peca = criar_peca(wardrobe_sapi, dono, catalogo)
    url = f"{PIECES}/{peca['idPeca']}"

    categoria = wardrobe_sapi.patch(url, params={"idUtilizador": dono}, data={"nome": "Novo", "idCategoria": 99999})
    assert categoria.status == 422
    assert categoria.json()["campos"] == [{"campo": "idCategoria", "erro": "categoria inexistente"}]

    etiqueta = wardrobe_sapi.patch(url, params={"idUtilizador": dono}, data={"nome": "Novo", "etiquetasMeteo": [99999]})
    assert etiqueta.status == 422
    assert etiqueta.json()["campos"] == [{"campo": "etiquetasMeteo", "erro": "etiqueta meteorológica inexistente"}]

    # As transações foram desfeitas: o nome e as etiquetas continuam os de antes
    assert wardrobe_sapi.get(url, params={"idUtilizador": dono}).json() == peca


def test_WDB04_corpo_vazio_422(wardrobe_sapi, dono, catalogo):
    peca = criar_peca(wardrobe_sapi, dono, catalogo)
    resposta = wardrobe_sapi.patch(f"{PIECES}/{peca['idPeca']}", params={"idUtilizador": dono}, data={})
    assert resposta.status == 422
    assert resposta.json()["campos"] == [{"campo": "corpo", "erro": "enviar pelo menos um campo para alterar"}]


# --- Contadores (GET /stats) --------------------------------------------------------------------


def test_STATS_contadores_sem_eliminadas(wardrobe_sapi, user_sapi, catalogo):
    id_utilizador = criar_utilizador(user_sapi)
    vazio = wardrobe_sapi.get(f"{WARDROBE_SAPI_URL}/stats", params={"idUtilizador": id_utilizador})
    assert vazio.status == 200
    assert vazio.json() == {"pecas": 0, "conjuntos": 0, "usos": 0, "favoritos": {"pecas": 0, "conjuntos": 0}}

    favorita = criar_peca(wardrobe_sapi, id_utilizador, catalogo)
    eliminada = criar_peca(wardrobe_sapi, id_utilizador, catalogo)
    criar_peca(wardrobe_sapi, id_utilizador, catalogo)
    wardrobe_sapi.patch(f"{PIECES}/{favorita['idPeca']}", params={"idUtilizador": id_utilizador}, data={"favorita": True})
    wardrobe_sapi.patch(
        f"{PIECES}/{eliminada['idPeca']}", params={"idUtilizador": id_utilizador}, data={"eliminadaData": "2026-11-18T12:00:00Z"}
    )

    contadores = wardrobe_sapi.get(f"{WARDROBE_SAPI_URL}/stats", params={"idUtilizador": id_utilizador}).json()
    assert contadores == {"pecas": 2, "conjuntos": 0, "usos": 0, "favoritos": {"pecas": 1, "conjuntos": 0}}
