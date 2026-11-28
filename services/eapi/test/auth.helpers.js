// Auth0 "de mentira" para os testes: um par de chaves RS256 e um servidor local com o JWKS.
// A EAPI valida os tokens a sério (assinatura, iss, aud, exp); só muda de onde vêm as chaves.
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

export const DOMINIO = 'login.teste.garms';
export const ISSUER = `https://${DOMINIO}/`;
export const AUDIENCE = 'https://garms.pt/api';
const KID = 'chave-de-teste';

/** Arranca o servidor do JWKS numa porta livre. */
export async function criarAuth0Falso() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const outra = await generateKeyPair('RS256'); // para tokens assinados por quem não é o Auth0
  const jwk = { ...(await exportJWK(publicKey)), kid: KID, alg: 'RS256', use: 'sig' };

  const servidor = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const jwksUri = `http://127.0.0.1:${servidor.address().port}/.well-known/jwks.json`;

  /**
   * Token como os do Auth0. `alteracoes` muda claims do payload; `opcoes` muda iss/aud/exp/chave.
   */
  async function token(alteracoes = {}, { issuer = ISSUER, audience = AUDIENCE, expiraEm = '1h', chave } = {}) {
    const agora = Math.floor(Date.now() / 1000);
    return new SignJWT({
      'https://garms/email': 'teste1@garms.pt',
      'https://garms/name': 'Teste Um',
      'https://garms/auth_time': agora,
      ...alteracoes,
    })
      .setProtectedHeader({ alg: 'RS256', kid: KID, typ: 'JWT' })
      .setSubject(alteracoes.sub ?? 'auth0|teste1')
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt(typeof expiraEm === 'number' ? expiraEm - 3600 : agora)
      .setExpirationTime(expiraEm)
      .sign(chave === 'outra' ? outra.privateKey : privateKey);
  }

  return {
    jwksUri,
    token,
    fechar: () => new Promise((resolve) => servidor.close(resolve)),
  };
}
