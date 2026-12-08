"""Configuração comum dos testes de API (pytest + Playwright APIRequestContext).

Os testes chamam a EAPI a correr (no compose, no cluster ou em `npm run dev:eapi`).
Endereço em EAPI_URL (por omissão http://localhost:3000).

Os testes de integração dos serviços internos (User SAPI, Wardrobe SAPI, Weather SAPI, Account PAPI,
Wardrobe PAPI) chamam-nos diretamente (só existem na rede interna; no compose as portas ficam em 127.0.0.1).
Precisam de INTERNAL_API_KEY (sem ela, são saltados) e dos URLs USER_SAPI_URL, WARDROBE_SAPI_URL,
WEATHER_SAPI_URL, ACCOUNT_PAPI_URL e WARDROBE_PAPI_URL (por omissão http://localhost:<porta>/api/v1).

Os testes dos eventos leem-nos pela API de gestão do RabbitMQ (RABBITMQ_MGMT_URL, por omissão
http://localhost:15672), com RABBITMQ_USER e RABBITMQ_PASSWORD; sem eles, são saltados.

Fotos (SCRUM-120): criar uma peça exige uma foto real no Supabase Storage (POST /photos antes do POST /pieces).
Os testes que precisam de fotos só correm com SUPABASE_URL no ambiente (sinal de que o compose tem as chaves);
sem ela, são saltados. O compose usa o bucket fotos-testes (decisão «Bucket de testes separado»), e no fim da
sessão as fotos dos utilizadores de teste são apagadas pelo DELETE /photos da Wardrobe SAPI.
"""

import os
import struct
import zlib

import pytest
from playwright.sync_api import APIRequestContext, Playwright

EAPI_URL = os.environ.get("EAPI_URL", "http://localhost:3000")
USER_SAPI_URL = os.environ.get("USER_SAPI_URL", "http://localhost:3001/api/v1").rstrip("/")
WARDROBE_SAPI_URL = os.environ.get("WARDROBE_SAPI_URL", "http://localhost:3002/api/v1").rstrip("/")
WARDROBE_PAPI_URL = os.environ.get("WARDROBE_PAPI_URL", "http://localhost:3006/api/v1").rstrip("/")
WEATHER_SAPI_URL = os.environ.get("WEATHER_SAPI_URL", "http://localhost:3003/api/v1").rstrip("/")
# API HTTP de gestão do RabbitMQ (só em 127.0.0.1 no compose), para os testes confirmarem os eventos
RABBITMQ_MGMT_URL = os.environ.get("RABBITMQ_MGMT_URL", "http://localhost:15672").rstrip("/")
ACCOUNT_PAPI_URL = os.environ.get("ACCOUNT_PAPI_URL", "http://localhost:3004/api/v1").rstrip("/")

# Fluxo de teste do Auth0 (aplicação «GARMS Testes», grant Password): token real de um utilizador
# de teste, validado pela EAPI como outro qualquer. Nunca se desliga a validação do token.
AUTH0_DOMAIN = os.environ.get("AUTH0_DOMAIN", "login.garms.pt")
AUTH0_AUDIENCE = os.environ.get("AUTH0_AUDIENCE", "https://garms.pt/api")
CREDENCIAIS_TESTE = ("AUTH0_TEST_CLIENT_ID", "AUTH0_TEST_CLIENT_SECRET", "TEST_USER1_EMAIL", "TEST_USER1_PASSWORD")

SUPABASE_CONFIGURADO = bool(os.environ.get("SUPABASE_URL"))
TAMANHO_MAXIMO_FOTO = 5 * 1024 * 1024

# Utilizadores que ficaram com fotos no bucket: apagadas no fim da sessão (apagar_fotos_dos_testes)
_UTILIZADORES_COM_FOTOS: set[int] = set()


def exigir_supabase() -> None:
    """Salta o teste se o compose não tiver o Supabase (sem fotos não se cria nenhuma peça)."""
    if not SUPABASE_CONFIGURADO:
        pytest.skip("sem SUPABASE_URL: os testes com fotos precisam do Supabase Storage (bucket fotos-testes)")


def registar_fotos(id_utilizador: int) -> None:
    """Marca o utilizador para lhe apagar as fotos no fim da sessão."""
    _UTILIZADORES_COM_FOTOS.add(id_utilizador)


def imagem_png(largura: int = 16, altura: int = 16, cor: tuple = (51, 102, 153)) -> bytes:
    """PNG válido de uma só cor, feito à mão (assinatura + IHDR + IDAT + IEND), sem bibliotecas de imagem."""

    def bloco(tipo: bytes, conteudo: bytes) -> bytes:
        return struct.pack(">I", len(conteudo)) + tipo + conteudo + struct.pack(">I", zlib.crc32(tipo + conteudo))

    linhas = (b"\x00" + bytes(cor) * largura) * altura  # cada linha começa pelo filtro 0
    return (
        b"\x89PNG\r\n\x1a\n"
        + bloco(b"IHDR", struct.pack(">IIBBBBB", largura, altura, 8, 2, 0, 0, 0))
        + bloco(b"IDAT", zlib.compress(linhas))
        + bloco(b"IEND", b"")
    )


def ficheiro(conteudo: bytes, nome: str = "peca.png", tipo: str = "image/png") -> dict:
    """Campo «ficheiro» do multipart (FicheiroImagem) no formato do Playwright."""
    return {"ficheiro": {"name": nome, "mimeType": tipo, "buffer": conteudo}}


@pytest.fixture(scope="session", autouse=True)
def apagar_fotos_dos_testes(playwright: Playwright):
    """No fim da sessão, DELETE /photos (Wardrobe SAPI) para cada utilizador de teste que ficou com fotos."""
    yield
    chave = os.environ.get("INTERNAL_API_KEY")
    if not chave or not _UTILIZADORES_COM_FOTOS:
        return
    contexto = playwright.request.new_context(extra_http_headers={"X-Internal-Api-Key": chave})
    for id_utilizador in sorted(_UTILIZADORES_COM_FOTOS):
        resposta = contexto.delete(f"{WARDROBE_SAPI_URL}/photos", params={"idUtilizador": id_utilizador})
        if resposta.status != 204:
            print(f"aviso: não foi possível apagar as fotos do utilizador {id_utilizador} (HTTP {resposta.status})")
    contexto.dispose()


@pytest.fixture(scope="session")
def eapi(playwright: Playwright) -> APIRequestContext:
    """Cliente HTTP para a EAPI (não abre browser nenhum)."""
    contexto = playwright.request.new_context(base_url=EAPI_URL)
    yield contexto
    contexto.dispose()


@pytest.fixture(scope="session")
def chave_interna() -> str:
    """X-Internal-Api-Key dos serviços internos. Sem ela no ambiente, o teste é saltado."""
    chave = os.environ.get("INTERNAL_API_KEY")
    if not chave:
        pytest.skip("sem INTERNAL_API_KEY: os testes dos serviços internos precisam da chave interna")
    return chave


@pytest.fixture(scope="session")
def user_sapi(playwright: Playwright, chave_interna: str) -> APIRequestContext:
    """Cliente HTTP para a User SAPI, já com a X-Internal-Api-Key. Os testes usam f"{USER_SAPI_URL}/users"."""
    contexto = playwright.request.new_context(extra_http_headers={"X-Internal-Api-Key": chave_interna})
    yield contexto
    contexto.dispose()


@pytest.fixture(scope="session")
def wardrobe_sapi(playwright: Playwright, chave_interna: str) -> APIRequestContext:
    """Cliente HTTP para a Wardrobe SAPI, já com a X-Internal-Api-Key. Os testes usam f"{WARDROBE_SAPI_URL}/pieces"."""
    contexto = playwright.request.new_context(extra_http_headers={"X-Internal-Api-Key": chave_interna})
    yield contexto
    contexto.dispose()


@pytest.fixture(scope="session")
def wardrobe_papi(playwright: Playwright, chave_interna: str) -> APIRequestContext:
    """Cliente HTTP para a Wardrobe PAPI, já com a X-Internal-Api-Key. Cada pedido leva o seu X-User-Id."""
    contexto = playwright.request.new_context(extra_http_headers={"X-Internal-Api-Key": chave_interna})
    yield contexto
    contexto.dispose()


@pytest.fixture(scope="session")
def weather_sapi(playwright: Playwright, chave_interna: str) -> APIRequestContext:
    """Cliente HTTP para a Weather SAPI, já com a X-Internal-Api-Key. Os testes usam f"{WEATHER_SAPI_URL}/forecast"."""
    contexto = playwright.request.new_context(extra_http_headers={"X-Internal-Api-Key": chave_interna})
    yield contexto
    contexto.dispose()


@pytest.fixture(scope="session")
def rabbit_gestao(playwright: Playwright) -> APIRequestContext:
    """Cliente da API de gestão do RabbitMQ (vhost garms). Sem RABBITMQ_USER/RABBITMQ_PASSWORD, o teste é saltado."""
    utilizador, password = os.environ.get("RABBITMQ_USER"), os.environ.get("RABBITMQ_PASSWORD")
    if not utilizador or not password:
        pytest.skip("sem RABBITMQ_USER/RABBITMQ_PASSWORD: os testes dos eventos precisam da API de gestão do RabbitMQ")
    contexto = playwright.request.new_context(
        base_url=RABBITMQ_MGMT_URL, http_credentials={"username": utilizador, "password": password}
    )
    yield contexto
    contexto.dispose()


@pytest.fixture(scope="session")
def account_papi(playwright: Playwright, chave_interna: str) -> APIRequestContext:
    """Cliente HTTP para a Account PAPI, já com a X-Internal-Api-Key. Os testes usam f"{ACCOUNT_PAPI_URL}/accounts"."""
    contexto = playwright.request.new_context(extra_http_headers={"X-Internal-Api-Key": chave_interna})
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


def saltar_se_meteo_indisponivel(resposta) -> None:
    """Salta o teste se o Open-Meteo (externo) não respondeu: 503 METEO_INDISPONIVEL, como manda o contrato.

    Os testes da meteorologia usam o Open-Meteo real. Quando ele demora mais do que o tempo limite (já aconteceu
    a partir dos servidores da CI), o serviço responde bem (503) mas o teste não pode confirmar a previsão.
    Só salta neste caso exato: qualquer outra resposta continua a ser avaliada pelo teste.
    """
    if resposta.status == 503:
        try:
            codigo = resposta.json().get("codigo")
        except Exception:  # corpo que não é JSON: não é o 503 do contrato, o teste avalia-o
            return
        if codigo == "METEO_INDISPONIVEL":
            pytest.skip("Open-Meteo não respondeu a tempo (503 METEO_INDISPONIVEL): serviço externo, não é um erro do GARMS")


def validar_formato_erro(corpo: dict) -> None:
    """Formato `Erro` dos contratos: { codigo, mensagem, campos? }, com codigo em MAIÚSCULAS."""
    assert set(corpo) <= {"codigo", "mensagem", "campos"}, f"campos a mais no Erro: {corpo}"
    assert isinstance(corpo.get("codigo"), str) and corpo["codigo"].isupper()
    assert isinstance(corpo.get("mensagem"), str) and corpo["mensagem"]
