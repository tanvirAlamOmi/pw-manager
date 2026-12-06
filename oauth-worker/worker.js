/**
 * Stateless GitHub OAuth token-exchange proxy for pw-store (Cloudflare Worker).
 *
 * Required Secrets (set in Cloudflare Dashboard -> Settings -> Variables and Secrets):
 *   - GITHUB_CLIENT_ID
 *   - GITHUB_CLIENT_SECRET
 *
 * Optional Variable:
 *   - ALLOWED_ORIGIN (e.g. "https://tanviralamomi.github.io") — defaults to "*"
 */

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '*';
  const allowed = env.ALLOWED_ORIGIN || '*';
  const allowOrigin = allowed === '*' ? '*' : origin === allowed ? origin : allowed;

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

function jsonResponse(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/client-id')) {
      if (!env.GITHUB_CLIENT_ID) {
        return jsonResponse({ error: 'GITHUB_CLIENT_ID is not configured.' }, 500, cors);
      }
      return jsonResponse({ client_id: env.GITHUB_CLIENT_ID }, 200, cors);
    }

    if (request.method === 'POST' && (url.pathname === '/' || url.pathname === '/token')) {
      if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
        return jsonResponse(
          { error: 'GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET is not configured.' },
          500,
          cors
        );
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body.' }, 400, cors);
      }

      const { code, redirect_uri } = body || {};
      if (!code || typeof code !== 'string') {
        return jsonResponse({ error: 'Missing OAuth code.' }, 400, cors);
      }

      const ghRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID,
          client_secret: env.GITHUB_CLIENT_SECRET,
          code,
          redirect_uri,
        }),
      });

      const ghData = await ghRes.json();
      if (!ghRes.ok || ghData.error) {
        return jsonResponse(
          {
            error: ghData.error || 'oauth_exchange_failed',
            error_description: ghData.error_description || 'GitHub token exchange failed.',
          },
          400,
          cors
        );
      }

      return jsonResponse(
        {
          access_token: ghData.access_token,
          token_type: ghData.token_type,
          scope: ghData.scope,
        },
        200,
        cors
      );
    }

    return jsonResponse({ error: 'Not found' }, 404, cors);
  },
};

