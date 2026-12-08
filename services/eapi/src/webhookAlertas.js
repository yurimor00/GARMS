// SUG-07: webhook de alertas meteorológicos do Tomorrow.io (POST /api/v1/webhooks/weather-alerts).
// O fornecedor não tem token do Auth0: prova quem é com a assinatura
//   X-Signature: t={timestamp em segundos},sig={HMAC-SHA256(segredo, timestamp) em hex}
// (o Tomorrow.io assina só o timestamp, não o corpo). A EAPI não interpreta o alerta: confirma a assinatura,
// responde 202 logo e reencaminha o corpo tal como veio à Weather SAPI, que o traduz
// (decisão «Weather SAPI traduz o alerta do Tomorrow.io»).
//
// Decisão «Falhas e detalhes dos alertas»:
// - sem segredo configurado: 503 WEBHOOK_INDISPONIVEL (erro de configuração, não «assinatura errada»);
// - se a Weather SAPI falhar depois do 202, o alerta perde-se e fica só um error no log.
import { createHmac, timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import { ErroApi } from '@garms/common';

export const CAMINHO_WEBHOOK = '/api/v1/webhooks/weather-alerts';
/** Diferença máxima entre o timestamp assinado e o relógio da EAPI (contra pedidos repetidos). */
export const TOLERANCIA_S = 5 * 60;

const assinaturaInvalida = () => new ErroApi(401, 'ASSINATURA_INVALIDA', 'Assinatura inválida.');

/**
 * Confirma o cabeçalho X-Signature.
 * @param {string | undefined} cabecalho ex.: "t=1733650000,sig=ab12…"
 * @param {string} segredo WEATHER_ALERT_WEBHOOK_SECRET
 * @param {number} agoraMs relógio da EAPI, em milissegundos
 * @returns {boolean}
 */
export function assinaturaValida(cabecalho, segredo, agoraMs) {
  if (typeof cabecalho !== 'string') return false;
  const partes = Object.fromEntries(
    cabecalho.split(',').map((parte) => {
      const i = parte.indexOf('=');
      return i < 0 ? [parte.trim(), ''] : [parte.slice(0, i).trim(), parte.slice(i + 1).trim()];
    }),
  );
  const { t, sig } = partes;
  if (!/^\d{1,12}$/.test(t ?? '') || !/^[0-9a-f]{64}$/i.test(sig ?? '')) return false;

  // Pedido antigo (ou com o relógio muito adiantado): recusado mesmo que a assinatura esteja certa
  if (Math.abs(agoraMs / 1000 - Number(t)) > TOLERANCIA_S) return false;

  const esperada = createHmac('sha256', segredo).update(t).digest();
  // Tempo constante: não deixa adivinhar a assinatura byte a byte pelo tempo de resposta
  return timingSafeEqual(esperada, Buffer.from(sig, 'hex'));
}

/**
 * Router do webhook. Tem de ser montado antes do express.json global e da autenticação por token.
 * @param {{
 *   segredo?: string,
 *   weatherSapi: { registarAlerta: (bruto: { dados: Uint8Array, tipo: string }) => Promise<unknown> },
 *   logger: import('pino').Logger,
 *   agora?: () => number,
 * }} opcoes
 */
export function rotaWebhookAlertas({ segredo, weatherSapi, logger, agora = Date.now }) {
  const router = Router();

  // Corpo em bruto: é reencaminhado sem ser aberto (a EAPI não conhece o formato do fornecedor)
  router.post(CAMINHO_WEBHOOK, express.raw({ type: () => true, limit: '1mb' }), (req, res) => {
    if (!segredo) {
      throw new ErroApi(503, 'WEBHOOK_INDISPONIVEL', 'Webhook de alertas não configurado.');
    }
    if (!assinaturaValida(req.get('X-Signature'), segredo, agora())) throw assinaturaInvalida();

    res.status(202).end();

    // Em segundo plano, depois de responder: o fornecedor não fica à espera da Weather SAPI
    const dados = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    // O logger já junta o correlationId do pedido (mixin do @garms/common)
    weatherSapi.registarAlerta({ dados, tipo: 'application/json' }).catch((erro) => {
      logger.error({ erro: erro.causa ?? erro.message }, 'alerta meteorológico não reencaminhado para a Weather SAPI: perdido');
    });
  });

  return router;
}
