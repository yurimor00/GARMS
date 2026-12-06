"""Desempenho do catálogo (NFR-03, SCRUM-47): o WDB-01 (GET /api/v1/pieces) através da EAPI.

NFR-03: «A aplicação deverá carregar o catálogo de vestuário num tempo máximo de 2 segundos, nas condições
normais de utilização e teste definidas para o projeto.» As condições estão em performance/README.md.

  1. Primeira página do guarda-roupa (o que a app pede ao abrir o catálogo): p95 ≤ 2 s.
  2. Todas as páginas de um guarda-roupa de 100 peças (o «Carregar mais»): cada uma ≤ 2 s.
  3. Pesquisa e filtros (F7): p95 ≤ 2 s.
  4. Carga: vários utilizadores ao mesmo tempo; sem erros e p95 ≤ 2 s. No cluster, com CARGA_K8S_NAMESPACE,
     confirma nos logs que os pedidos foram distribuídos por 2 ou mais réplicas da EAPI (load balancer do Traefik).

O tempo do browser (até a grelha aparecer no ecrã) é medido pelo E2E: tests/e2e/test_guarda_roupa.py
(test_NFR03_catalogo_carrega_em_menos_de_2s), em desktop e com --device "Pixel 7".
"""

import math
import os
import re
import shutil
import subprocess
import time
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError, URLError

import pytest
from playwright.sync_api import APIRequestContext

from conftest import AQUECIMENTO, EAPI_URL, LIMITE_NFR03_S, REPETICOES, TAMANHO_PAGINA, percentil, resumo

CARGA_UTILIZADORES = int(os.environ.get("CARGA_UTILIZADORES", "20"))
CARGA_PEDIDOS = int(os.environ.get("CARGA_PEDIDOS", "10"))
CARGA_K8S_NAMESPACE = os.environ.get("CARGA_K8S_NAMESPACE")


def medir(eapi: APIRequestContext, params: dict, repeticoes: int = REPETICOES) -> list[float]:
    """Faz o pedido `repeticoes` vezes (depois do aquecimento) e devolve os tempos em segundos."""
    for _ in range(AQUECIMENTO):
        eapi.get("/api/v1/pieces", params=params)
    tempos = []
    for _ in range(repeticoes):
        inicio = time.perf_counter()
        resposta = eapi.get("/api/v1/pieces", params=params)
        tempos.append(time.perf_counter() - inicio)
        assert resposta.status == 200, resposta.text()
    return tempos


def registar(resultados: list, teste: str, tempos: list[float], passou: bool, **extra) -> dict:
    medicao = {"teste": teste, **resumo(tempos), "passou": passou, "extra": extra}
    resultados.append(medicao)
    print(f"\n{teste}: {medicao}")
    return medicao


def test_NFR03_WDB01_primeira_pagina(eapi, guarda_roupa, resultados):
    """O pedido que a app faz ao abrir o catálogo: página 1, 12 peças."""
    tempos = medir(eapi, {"page": 1, "size": TAMANHO_PAGINA})
    p95 = percentil(tempos, 95)
    registar(resultados, "WDB-01 primeira página", tempos, p95 <= LIMITE_NFR03_S)
    assert p95 <= LIMITE_NFR03_S, f"p95 de {p95:.3f} s (NFR-03: até {LIMITE_NFR03_S} s)"


def test_NFR03_WDB01_todas_as_paginas(eapi, guarda_roupa, resultados):
    """Cada página do guarda-roupa (o «Carregar mais»), com 100 peças são 9 páginas."""
    paginas = math.ceil(guarda_roupa / TAMANHO_PAGINA)
    tempos = []
    for pagina in range(1, paginas + 1):
        tempos += medir(eapi, {"page": pagina, "size": TAMANHO_PAGINA}, repeticoes=3)
    lenta = max(tempos)
    registar(resultados, "WDB-01 todas as páginas", tempos, lenta <= LIMITE_NFR03_S, paginas=paginas)
    assert lenta <= LIMITE_NFR03_S, f"a página mais lenta demorou {lenta:.3f} s (NFR-03: até {LIMITE_NFR03_S} s)"


def test_NFR03_WDB01_pesquisa_e_filtros(eapi, guarda_roupa, resultados):
    """Pesquisa e filtros da F7 (SCRUM-117): os mesmos parâmetros que a app envia."""
    filtros = [
        {"q": "desempenho"},
        {"estacao": "inverno"},
        {"corNome": "azul"},
        {"favorita": "true"},
        {"q": "desempenho", "estacao": "verao", "corNome": "preto"},
    ]
    tempos = []
    for filtro in filtros:
        tempos += medir(eapi, {**filtro, "page": 1, "size": TAMANHO_PAGINA}, repeticoes=max(1, REPETICOES // 4))
    p95 = percentil(tempos, 95)
    registar(resultados, "WDB-01 pesquisa e filtros", tempos, p95 <= LIMITE_NFR03_S, combinacoes=len(filtros))
    assert p95 <= LIMITE_NFR03_S, f"p95 de {p95:.3f} s (NFR-03: até {LIMITE_NFR03_S} s)"


# ---------------------------------------------------------------- carga


def _pedido(url: str, token: str) -> tuple[float, int]:
    """Um GET da primeira página; devolve (segundos, código HTTP; 0 = sem ligação)."""
    pedido = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"})
    inicio = time.perf_counter()
    try:
        with urllib.request.urlopen(pedido, timeout=10) as resposta:
            resposta.read()
            estado = resposta.status
    except HTTPError as erro:
        estado = erro.code
    except (URLError, TimeoutError, OSError):
        estado = 0
    return time.perf_counter() - inicio, estado


def _pedidos_por_replica(namespace: str, segundos: int) -> Counter:
    """Conta, nos logs do kubectl, os «GET /api/v1/pieces 200» de cada pod da EAPI nos últimos `segundos`."""
    comando = [
        "kubectl", "-n", namespace, "logs", "-l", "app=eapi",
        "--prefix", "--tail=-1", f"--since={segundos}s", "--max-log-requests=10",
    ]
    saida = subprocess.run(comando, capture_output=True, text=True, timeout=60, check=True).stdout
    por_pod = Counter()
    for linha in saida.splitlines():
        pod = re.match(r"^\[pod/([^/\]]+)/", linha)
        if pod and "GET /api/v1/pieces 200" in linha:
            por_pod[pod.group(1)] += 1
    return por_pod


def test_carga_EAPI_varios_utilizadores_em_simultaneo(token, guarda_roupa, resultados):
    """CARGA_UTILIZADORES pedidos em paralelo, CARGA_PEDIDOS cada um: sem erros e p95 ≤ 2 s.

    No cluster (EAPI_URL=http://localhost e CARGA_K8S_NAMESPACE=garms), confirma que os pedidos chegaram a
    2 ou mais réplicas da EAPI: é o load balancer do Traefik e do Service a distribuí-los.
    """
    url = f"{EAPI_URL}/api/v1/pieces?page=1&size={TAMANHO_PAGINA}"
    total_pedidos = CARGA_UTILIZADORES * CARGA_PEDIDOS

    inicio = time.perf_counter()
    with ThreadPoolExecutor(max_workers=CARGA_UTILIZADORES) as executor:
        respostas = list(executor.map(lambda _: _pedido(url, token), range(total_pedidos)))
    duracao = time.perf_counter() - inicio

    tempos = [t for t, _ in respostas]
    erros = sum(1 for _, estado in respostas if estado != 200)
    p95 = percentil(tempos, 95)
    extra = {
        "utilizadores": CARGA_UTILIZADORES,
        "pedidos/s": round(total_pedidos / duracao, 1),
        "erros": erros,
    }

    replicas = None
    if CARGA_K8S_NAMESPACE:
        if not shutil.which("kubectl"):
            pytest.fail("CARGA_K8S_NAMESPACE definido, mas o kubectl não está no PATH")
        replicas = _pedidos_por_replica(CARGA_K8S_NAMESPACE, math.ceil(duracao) + 30)
        extra["réplicas"] = " / ".join(f"{pod}: {n}" for pod, n in sorted(replicas.items())) or "nenhuma"

    passou = erros == 0 and p95 <= LIMITE_NFR03_S and (replicas is None or len(replicas) >= 2)
    registar(resultados, "Carga na EAPI", tempos, passou, **extra)

    assert erros == 0, f"{erros} de {total_pedidos} pedidos falharam"
    assert p95 <= LIMITE_NFR03_S, f"p95 de {p95:.3f} s com {CARGA_UTILIZADORES} utilizadores (NFR-03: até {LIMITE_NFR03_S} s)"
    if replicas is not None:
        assert len(replicas) >= 2, f"os pedidos só chegaram a {len(replicas)} réplica(s): {dict(replicas)}"