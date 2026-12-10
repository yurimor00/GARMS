# Gera as visualizações e o painel «GARMS · Serviços» (SCRUM-129) e põe-nos no garms.ndjson (substitui os que
# já lá estão com o mesmo id). Métricas por serviço a partir dos logs dos pedidos HTTP (pino-http: servico,
# res.statusCode, duracaoMs): pedidos, latência p95, erros 5xx e um resumo.
#   python deploy/elk/kibana/gerar_painel.py deploy/elk/kibana/garms.ndjson
import json, sys
destino = sys.argv[1]
REF = [{"name": "kibanaSavedObjectMeta.searchSourceJSON.index", "type": "index-pattern", "id": "garms-logs"}]

def fonte(query):
    return {"searchSourceJSON": json.dumps({"query": {"query": query, "language": "kuery"}, "filter": [],
                                             "indexRefName": "kibanaSavedObjectMeta.searchSourceJSON.index"})}

def eixo_tempo():
    return {"id": "2", "enabled": True, "type": "date_histogram", "schema": "segment",
            "params": {"field": "@timestamp", "useNormalizedEsInterval": True, "interval": "auto",
                       "drop_partials": False, "min_doc_count": 1, "extended_bounds": {}}}

def por_servico(schema="group", ordem="1"):
    # ordem "_key": por nome. Com um percentil na métrica "1", o Elasticsearch recusa ordenar por ela (vários valores)
    return {"id": "3", "enabled": True, "type": "terms", "schema": schema,
            "params": {"field": "servico", "orderBy": ordem, "order": "asc" if ordem == "_key" else "desc", "size": 10,
                       "otherBucket": False, "missingBucket": False}}

def grafico(tipo, titulo_eixo):
    return {"type": tipo, "grid": {"categoryLines": False},
            "categoryAxes": [{"id": "CategoryAxis-1", "type": "category", "position": "bottom", "show": True, "style": {},
                              "scale": {"type": "linear"}, "labels": {"show": True, "filter": True, "truncate": 100}, "title": {}}],
            "valueAxes": [{"id": "ValueAxis-1", "name": "LeftAxis-1", "type": "value", "position": "left", "show": True, "style": {},
                           "scale": {"type": "linear", "mode": "normal"},
                           "labels": {"show": True, "rotate": 0, "filter": False, "truncate": 100}, "title": {"text": titulo_eixo}}],
            "seriesParams": [{"show": True, "type": tipo, "mode": "normal", "data": {"label": titulo_eixo, "id": "1"},
                              "valueAxis": "ValueAxis-1", "drawLinesBetweenPoints": True, "lineWidth": 2,
                              "interpolate": "linear", "showCircles": True}],
            "addTooltip": True, "addLegend": True, "legendPosition": "right", "times": [], "addTimeMarker": False,
            "thresholdLine": {"show": False, "value": 10, "width": 1, "style": "full", "color": "#E7664C"},
            "labels": {}, "palette": {"type": "palette", "name": "default"}, "truncateLegend": True,
            "maxLegendLines": 1, "detailedTooltip": True, "fittingFunction": "linear", "radiusRatio": 9}

def vis(id_, titulo, descricao, tipo, aggs, params, query):
    return {"type": "visualization", "id": id_, "references": REF,
            "attributes": {"title": titulo, "description": descricao, "uiStateJSON": "{}", "version": 1,
                           "visState": json.dumps({"title": titulo, "type": tipo, "aggs": aggs, "params": params}),
                           "kibanaSavedObjectMeta": fonte(query)}}

PEDIDOS = "res.statusCode:*"  # uma linha por pedido HTTP (pino-http)
objetos = [
    vis("garms-pedidos", "GARMS · Pedidos por serviço", "Pedidos HTTP por serviço ao longo do tempo", "line",
        [{"id": "1", "enabled": True, "type": "count", "schema": "metric", "params": {}}, eixo_tempo(), por_servico()],
        grafico("line", "Pedidos"), PEDIDOS),
    vis("garms-latencia", "GARMS · Latência p95 por serviço (ms)", "Percentil 95 de duracaoMs por serviço", "line",
        [{"id": "1", "enabled": True, "type": "percentiles", "schema": "metric", "params": {"field": "duracaoMs", "percents": [95]}},
         eixo_tempo(), por_servico(ordem="_key")],
        grafico("line", "Latência p95 (ms)"), PEDIDOS),
    vis("garms-erros-5xx", "GARMS · Erros 5xx por serviço", "Respostas com código 5xx por serviço", "histogram",
        [{"id": "1", "enabled": True, "type": "count", "schema": "metric", "params": {}}, eixo_tempo(), por_servico()],
        grafico("histogram", "Erros 5xx"), "res.statusCode >= 500"),
    vis("garms-resumo", "GARMS · Resumo por serviço", "Pedidos, latência média e p95 por serviço", "table",
        [{"id": "1", "enabled": True, "type": "count", "schema": "metric", "params": {"customLabel": "Pedidos"}},
         {"id": "4", "enabled": True, "type": "avg", "schema": "metric", "params": {"field": "duracaoMs", "customLabel": "Latência média (ms)"}},
         {"id": "5", "enabled": True, "type": "percentiles", "schema": "metric", "params": {"field": "duracaoMs", "percents": [95], "customLabel": "Latência p95 (ms)"}},
         por_servico("bucket")],
        {"perPage": 10, "showPartialRows": False, "showMetricsAtAllLevels": False, "showTotal": False,
         "totalFunc": "sum", "percentageCol": ""}, PEDIDOS),
]

posicoes = [("garms-pedidos", 0, 0, 24, 15), ("garms-latencia", 24, 0, 24, 15),
            ("garms-erros-5xx", 0, 15, 24, 15), ("garms-resumo", 24, 15, 24, 15)]
paineis, refs = [], []
for i, (id_, x, y, w, h) in enumerate(posicoes, 1):
    paineis.append({"panelIndex": str(i), "gridData": {"x": x, "y": y, "w": w, "h": h, "i": str(i)},
                    "embeddableConfig": {}, "panelRefName": f"panel_{i}"})
    refs.append({"name": f"panel_{i}", "type": "visualization", "id": id_})
objetos.append({"type": "dashboard", "id": "garms-servicos", "references": refs,
                "attributes": {"title": "GARMS · Serviços",
                               "description": "Métricas por serviço a partir dos logs dos pedidos (SCRUM-129): pedidos, latência e erros",
                               "panelsJSON": json.dumps(paineis), "optionsJSON": json.dumps({"useMargins": True, "hidePanelTitles": False}),
                               "timeRestore": True, "timeFrom": "now-1h", "timeTo": "now", "refreshInterval": {"pause": False, "value": 30000},
                               "version": 1, "kibanaSavedObjectMeta": {"searchSourceJSON": json.dumps({"query": {"query": "", "language": "kuery"}, "filter": []})}}})

linhas = [l for l in open(destino, encoding="utf-8").read().splitlines() if l.strip()]
ids_novos = {o["id"] for o in objetos}
linhas = [l for l in linhas if json.loads(l)["id"] not in ids_novos] + [json.dumps(o, ensure_ascii=False) for o in objetos]
open(destino, "w", encoding="utf-8", newline="").write("\n".join(linhas) + "\n")
print(len(linhas), "objetos no ndjson")
