"""Configuração dos testes de desempenho (NFR-03, SCRUM-47): pytest + Playwright (APIRequestContext).

Medem o WDB-01 (GET /api/v1/pieces) através da EAPI, com um token real do utilizador de teste 1, como a app:
  - em local, com o compose (EAPI_URL=http://localhost:3000, o padrão);
  - no cluster (Kubernetes do Docker Desktop), pelo Traefik (EAPI_URL=http://localhost).

Condições de teste (critério de aceitação do SCRUM-47), todas configuráveis por variáveis de ambiente:
  DESEMPENHO_PECAS      peças no guarda-roupa do utilizador de teste (por omissão 100, «tamanho realista»)
  DESEMPENHO_REPETICOES pedidos medidos por teste, depois de 2 de aquecimento (por omissão 20)
  CARGA_UTILIZADORES    utilizadores em simultâneo no teste de carga (por omissão 20)
  CARGA_PEDIDOS         pedidos por utilizador no teste de carga (por omissão 10)
  CARGA_K8S_NAMESPACE   se definido (ex.: garms), conta nos logs do kubectl quantos pedidos cada réplica atendeu
  DESEMPENHO_MANTER     se 1, não apaga as peças criadas no fim (para repetir sem as criar de novo)

Precisa de AUTH0_TEST_CLIENT_ID, AUTH0_TEST_CLIENT_SECRET, TEST_USER1_EMAIL e TEST_USER1_PASSWORD no terminal
(como os testes de API); sem elas, os testes são saltados.
"""

import json
import math
import os
import platform
import statistics
from datetime import datetime
from pathlib import Path

import pytest
from playwright.sync_api import APIRequestContext, Playwright

EAPI_URL = os.environ.get("EAPI_URL", "http://localhost:3000").rstrip("/")
AUTH0_DOMAIN = os.environ.get("AUTH0_DOMAIN", "login.garms.pt")
AUTH0_AUDIENCE = os.environ.get("AUTH0_AUDIENCE", "https://garms.pt/api")
CREDENCIAIS_TESTE = ("AUTH0_TEST_CLIENT_ID", "AUTH0_TEST_CLIENT_SECRET", "TEST_USER1_EMAIL", "TEST_USER1_PASSWORD")

LIMITE_NFR03_S = 2.0
TAMANHO_PAGINA = 12  # o mesmo da app (frontend/src/paginas/GuardaRoupa/GuardaRoupa.jsx)
N_PECAS = int(os.environ.get("DESEMPENHO_PECAS", "100"))
REPETICOES = int(os.environ.get("DESEMPENHO_REPETICOES", "20"))
AQUECIMENTO = 2

PASTA_RESULTADOS = Path(__file__).parent / "resultados"


# ---------------------------------------------------------------- estatística


def percentil(valores: list[float], p: float) -> float:
    """Percentil pelo método do valor mais próximo (o p95 de 20 medições é a 19.ª mais rápida)."""
    ordenados = sorted(valores)
    indice = max(0, math.ceil(p / 100 * len(ordenados)) - 1)
    return ordenados[indice]


def resumo(tempos_s: list[float]) -> dict:
    """Mediana, p95 e máximo em milissegundos."""
    return {
        "pedidos": len(tempos_s),
        "mediana_ms": round(statistics.median(tempos_s) * 1000),
        "p95_ms": round(percentil(tempos_s, 95) * 1000),
        "max_ms": round(max(tempos_s) * 1000),
    }


# ---------------------------------------------------------------- clientes e token


@pytest.fixture(scope="session")
def token(playwright: Playwright) -> str:
    """Access token do utilizador de teste 1 (fluxo de teste do Auth0). Sem as credenciais, o teste é saltado."""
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
    valor = resposta.json()["access_token"]
    contexto.dispose()
    return valor


@pytest.fixture(scope="session")
def eapi(playwright: Playwright, token: str) -> APIRequestContext:
    """Cliente HTTP para a EAPI, já com o token (não abre browser nenhum)."""
    try:
        contexto = playwright.request.new_context(
            base_url=EAPI_URL, extra_http_headers={"Authorization": f"Bearer {token}"}
        )
        contexto.get("/health/live", timeout=5000)
    except Exception as erro:  # noqa: BLE001 — qualquer falha de ligação tem a mesma resposta
        pytest.exit(f"A EAPI não responde em {EAPI_URL} ({erro}). Levantar o compose ou o cluster primeiro.", returncode=1)
    yield contexto
    contexto.dispose()


def total_de_pecas(eapi: APIRequestContext, **filtros) -> int:
    resposta = eapi.get("/api/v1/pieces", params={"page": 1, "size": 1, **filtros})
    assert resposta.status == 200, resposta.text()
    return int(resposta.headers["x-total-count"])


# ---------------------------------------------------------------- guarda-roupa de tamanho realista


@pytest.fixture(scope="session")
def guarda_roupa(eapi: APIRequestContext) -> int:
    """Garante que o utilizador de teste tem pelo menos N_PECAS peças (cria as que faltam, «Desempenho NNN»).

    As peças criadas aqui são apagadas no fim (DELETE, eliminação lógica), a não ser com DESEMPENHO_MANTER=1.
    Até ao SCRUM-120 (fotos no Supabase), a Wardrobe SAPI só confirma que a foto está na pasta do utilizador:
    usa-se um caminho inventado em pecas/{idUtilizador}/, como nos testes de API.
    """
    id_utilizador = eapi.get("/api/v1/me").json()["idUtilizador"]
    catalogo = eapi.get("/api/v1/catalog").json()
    categorias = [c["idCategoria"] for c in catalogo["categorias"]]
    etiquetas = [e["idEtiquetaMeteorologica"] for e in catalogo["etiquetasMeteo"]]
    estacoes = ["primavera", "verao", "outono", "inverno"]
    cores = [("preto", "#111827"), ("azul", "#2563EB"), ("bege", "#D6C7A1"), ("verde", "#2F5D50"), ("cinzento", "#6B7280")]

    existentes = total_de_pecas(eapi)
    criadas = []
    for i in range(existentes, N_PECAS):
        cor_nome, cor_codigo = cores[i % len(cores)]
        resposta = eapi.post(
            "/api/v1/pieces",
            data={
                "foto": f"pecas/{id_utilizador}/desempenho-{i:03d}.jpg",
                "nome": f"Desempenho {i + 1:03d}",
                "idCategoria": categorias[i % len(categorias)],
                "estacao": [estacoes[i % 4], estacoes[(i + 1) % 4]],
                "corNome": cor_nome,
                "corCodigo": cor_codigo,
                "etiquetasMeteo": [etiquetas[i % len(etiquetas)]],
            },
        )
        assert resposta.status == 201, resposta.text()
        criadas.append(resposta.json()["idPeca"])

    total = total_de_pecas(eapi)
    assert total >= N_PECAS, f"o guarda-roupa tem {total} peças, esperava pelo menos {N_PECAS}"
    yield total

    if os.environ.get("DESEMPENHO_MANTER") != "1":
        for id_peca in criadas:
            eapi.delete(f"/api/v1/pieces/{id_peca}")


# ---------------------------------------------------------------- relatório dos resultados


@pytest.fixture(scope="session")
def resultados(guarda_roupa: int):
    """Junta as medições dos testes e grava-as no fim em performance/resultados/ (Markdown e JSON)."""
    medicoes: list[dict] = []
    yield medicoes
    if not medicoes:
        return

    agora = datetime.now()
    alvo = EAPI_URL.split("://", 1)[-1].replace(":", "-").replace("/", "-")
    nome = f"{agora:%Y-%m-%d_%H%M}_{alvo}"
    condicoes = {
        "data": agora.isoformat(timespec="seconds"),
        "eapi": EAPI_URL,
        "pecas_no_guarda_roupa": guarda_roupa,
        "tamanho_pagina": TAMANHO_PAGINA,
        "repeticoes": REPETICOES,
        "aquecimento": AQUECIMENTO,
        "limite_s": LIMITE_NFR03_S,
        "maquina": f"{platform.system()} {platform.release()}, Python {platform.python_version()}",
    }
    PASTA_RESULTADOS.mkdir(exist_ok=True)
    (PASTA_RESULTADOS / f"{nome}.json").write_text(
        json.dumps({"condicoes": condicoes, "medicoes": medicoes}, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    linhas = [
        f"# Desempenho do catálogo (NFR-03) — {agora:%d/%m/%Y %H:%M}",
        "",
        f"- **EAPI:** {EAPI_URL}",
        f"- **Guarda-roupa:** {guarda_roupa} peças do utilizador de teste 1, páginas de {TAMANHO_PAGINA}",
        f"- **Medição:** {REPETICOES} pedidos por teste, depois de {AQUECIMENTO} de aquecimento",
        f"- **Limite:** p95 ≤ {LIMITE_NFR03_S:.0f} s ({LIMITE_NFR03_S * 1000:.0f} ms)",
        f"- **Máquina que mediu:** {condicoes['maquina']}",
        "",
        "| Teste | Pedidos | Mediana (ms) | p95 (ms) | Máximo (ms) | Outros dados | Resultado |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for m in medicoes:
        extra = ", ".join(f"{k}: {v}" for k, v in m.get("extra", {}).items()) or "—"
        estado = "✅ passou" if m["passou"] else "❌ falhou"
        linhas.append(
            f"| {m['teste']} | {m['pedidos']} | {m['mediana_ms']} | {m['p95_ms']} | {m['max_ms']} | {extra} | {estado} |"
        )
    (PASTA_RESULTADOS / f"{nome}.md").write_text("\n".join(linhas) + "\n", encoding="utf-8")
    print(f"\nResultados gravados em {PASTA_RESULTADOS / nome}.md")