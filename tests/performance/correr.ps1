# Corre um teste de desempenho (k6 em Docker, sem instalar nada) contra a EAPI atrás do Traefik.
#   tests/performance/correr.ps1 catalogo     # NFR-03: GET /pieces e GET /catalog em <= 2 s
#   tests/performance/correr.ps1 carga        # carga na EAPI com várias réplicas
# As credenciais do utilizador de teste vêm do .env da raiz e só ficam neste processo; o docker recebe
# apenas os nomes das variáveis (-e NOME), por isso os valores nunca aparecem na linha de comandos.
# Resumo em JSON em tests/reports/desempenho-<teste>.json (pasta fora do Git).
param(
  [Parameter(Mandatory = $true)][ValidateSet('catalogo', 'carga')][string]$Teste,
  [string]$BaseUrl = 'http://host.docker.internal'
)
$ErrorActionPreference = 'Stop'

$aqui = $PSScriptRoot
$raiz = Resolve-Path (Join-Path $aqui '../..')
$relatorios = Join-Path $raiz 'tests/reports'
New-Item -ItemType Directory -Force $relatorios | Out-Null

$variaveis = 'AUTH0_DOMAIN', 'AUTH0_AUDIENCE', 'AUTH0_TEST_CLIENT_ID', 'AUTH0_TEST_CLIENT_SECRET', 'TEST_USER1_EMAIL', 'TEST_USER1_PASSWORD'
foreach ($v in $variaveis) {
  $linha = Select-String -Path (Join-Path $raiz '.env') -Pattern "^$v=(.*)$"
  if ($linha) { Set-Item "env:$v" $linha.Matches[0].Groups[1].Value }
}
$env:BASE_URL = $BaseUrl

$argumentosEnv = foreach ($v in $variaveis + 'BASE_URL') { '-e'; $v }
docker run --rm @argumentosEnv `
  -v "${aqui}:/scripts:ro" -v "${relatorios}:/relatorios" `
  grafana/k6:0.54.0 run --summary-export "/relatorios/desempenho-$Teste.json" "/scripts/$Teste.js"
exit $LASTEXITCODE
