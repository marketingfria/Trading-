import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbManager } from './server/protection/dbManager';
import { apiRouter } from './server/api';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  // Initialize & audit the 3 separated SQLite databases before accepting traffic
  const initialStatus = dbManager.init();
  console.log(
    `[Trading Inteligente] Estado inicial: ${initialStatus.state} · writesBlocked=${initialStatus.writesBlocked}`
  );

  const app = express();
  const port = Number(process.env.PORT) || 3000;

  // Use generous JSON body limit strictly for /api/system/backups/* base64 payloads
  app.use('/api/system/backups', express.json({ limit: '48mb' }));
  app.use('/api', express.json({ limit: '256kb' }));
  app.use('/api', apiRouter);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[Trading Inteligente] Servidor local escuchando en http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('[Trading Inteligente] Fallo crítico al iniciar:', err);
  process.exit(1);
});
