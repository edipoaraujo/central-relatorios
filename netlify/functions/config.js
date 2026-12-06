'use strict';

/**
 * Entrega ao navegador apenas as configurações PÚBLICAS do Supabase.
 * A anon key é pública por natureza (a segurança dos dados vem do RLS).
 * A AI_API_KEY NUNCA é exposta aqui.
 */
exports.handler = async () => {
  const config = {
    SUPABASE_URL: (process.env.SUPABASE_URL || '').trim(),
    SUPABASE_ANON_KEY: (process.env.SUPABASE_ANON_KEY || '').trim(),
  };

  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
    body: `window.__ENV__ = Object.freeze(${JSON.stringify(config)});`,
  };
};
