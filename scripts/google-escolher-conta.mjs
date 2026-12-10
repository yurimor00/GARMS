// Faz o Google perguntar sempre que conta usar no login social do GARMS.
// Sem isto, «Continuar com Google» entra logo na conta Google já aberta no browser, e quem quer criar
// uma conta nova com outro Google volta a cair na mesma conta. O Auth0 só passa prompt=select_account
// ao Google se a ligação google-oauth2 o tiver em options.upstream_params (não há opção no dashboard).
//
// Uso (na raiz do repositório):
//   node --env-file=.env scripts/google-escolher-conta.mjs            → mostra o que vai mudar
//   node --env-file=.env scripts/google-escolher-conta.mjs --aplicar  → aplica
// Precisa de AUTH0_MGMT_DOMAIN e de um token da Management API com read:connections e update:connections:
// AUTH0_MGMT_TOKEN (ex.: o do API Explorer no dashboard) ou, em alternativa, AUTH0_M2M_CLIENT_ID/SECRET.
//
// Atenção: o PATCH de uma ligação substitui o objeto options inteiro, por isso lê-se primeiro e junta-se.

// Como na Account PAPI (src/config.js): aceita o domínio com ou sem https:// e barra final
const dominio = (process.env.AUTH0_MGMT_DOMAIN ?? '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const aplicar = process.argv.includes('--aplicar');
if (!dominio) throw new Error('Falta AUTH0_MGMT_DOMAIN no .env');

async function obterToken() {
  if (process.env.AUTH0_MGMT_TOKEN) return process.env.AUTH0_MGMT_TOKEN;
  const r = await fetch(`https://${dominio}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: process.env.AUTH0_M2M_CLIENT_ID,
      client_secret: process.env.AUTH0_M2M_CLIENT_SECRET,
      audience: `https://${dominio}/api/v2/`,
    }),
  });
  if (!r.ok) throw new Error(`O Auth0 recusou as credenciais M2M (${r.status}). Usa AUTH0_MGMT_TOKEN.`);
  return (await r.json()).access_token;
}

const token = await obterToken();
const api = (caminho, init = {}) =>
  fetch(`https://${dominio}/api/v2${caminho}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers },
  }).then(async (r) => {
    if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${caminho}: ${r.status} ${await r.text()}`);
    return r.json();
  });

const [ligacao] = await api('/connections?strategy=google-oauth2&fields=id,name,options');
if (!ligacao) throw new Error('Não há nenhuma ligação google-oauth2 no tenant');

const atual = ligacao.options?.upstream_params ?? null;
const upstream_params = { ...(atual ?? {}), prompt: { value: 'select_account' } };
console.log(`Ligação ${ligacao.name} (${ligacao.id})`);
console.log('upstream_params atual:', JSON.stringify(atual));
console.log('upstream_params novo: ', JSON.stringify(upstream_params));

if (!aplicar) {
  console.log('\nNada foi mudado. Corre com --aplicar para gravar.');
} else {
  await api(`/connections/${ligacao.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ options: { ...ligacao.options, upstream_params } }),
  });
  console.log('\nFeito: o Google passa a perguntar que conta usar.');
}
