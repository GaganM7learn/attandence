import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

function loadLocalEnvForApiDev(root: string) {
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(root, filename);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx === -1) continue;
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

/**
 * Serves /api/* locally using the exact Vercel TypeScript handlers during `npm run dev`.
 */
function vercelApiDevPlugin(): Plugin {
  return {
    name: 'nxgen-vercel-api-dev',
    configureServer(server) {
      loadLocalEnvForApiDev(server.config.root);

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        if (!rawUrl.startsWith('/api/')) {
          next();
          return;
        }

        const [pathname, queryString = ''] = rawUrl.split('?');
        const segments = pathname.replace(/^\/api\//, '').split('/').filter(Boolean);

        let handlerFile: string | null = null;
        const query: Record<string, string> = {};
        const searchParams = new URLSearchParams(queryString);
        for (const [k, v] of searchParams.entries()) {
          query[k] = v;
        }

        const apiRoot = path.join(server.config.root, 'api');
        if (segments[0] === 'verify' && segments.length === 2) {
          handlerFile = path.join(apiRoot, 'verify', '[token].ts');
          query.token = decodeURIComponent(segments[1]);
        } else {
          const direct = path.join(apiRoot, ...segments) + '.ts';
          if (fs.existsSync(direct) && !segments[0]?.startsWith('_')) {
            handlerFile = direct;
          }
        }

        if (!handlerFile || !fs.existsSync(handlerFile)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'API route not found.' }));
          return;
        }

        try {
          const mod = await server.ssrLoadModule(pathToFileURL(handlerFile).href);
          const handler = mod.default;

          // Augment Node IncomingMessage & ServerResponse with VercelRequest / VercelResponse methods
          const vercelReq = Object.assign(req, { query });
          const vercelRes = Object.assign(res, {
            status(code: number) {
              res.statusCode = code;
              return vercelRes;
            },
            json(data: unknown) {
              if (!res.headersSent) {
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
              }
              res.end(JSON.stringify(data));
              return vercelRes;
            },
            send(body: Buffer | string) {
              res.end(body);
              return vercelRes;
            },
          });

          await handler(vercelReq, vercelRes);
        } catch (err) {
          console.error('[dev-api]', err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : 'Internal API error',
              })
            );
          }
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), vercelApiDevPlugin()],
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          supabase: ['@supabase/supabase-js'],
          qr: ['qrcode', 'html5-qrcode'],
        },
      },
    },
  },
});
