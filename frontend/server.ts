import express from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import resetPasswordHandler from "./api/admin/reset-password";
import plannerSuggestHandler from "./api/planner/suggest";
import healthHandler from "./api/health";
import driveUploadSessionHandler from "./api/drive/upload-session";
import driveFileHandler from "./api/drive/file";
import { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID, adminDb } from "./api/lib/firebase-admin";

dotenv.config();

// Process-level unhandledRejection / uncaughtException loggers
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception thrown:', err);
});

export { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID, adminDb };

export const app = express();

const STATIC_ASSET_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|css|map|json|webmanifest|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|wasm|txt|xml)$/i;

function isStaticAssetRequest(reqPath: string): boolean {
  const clean = (reqPath || '').split('?')[0];
  return (
    clean.startsWith('/assets/') ||
    clean.startsWith('/api/') ||
    STATIC_ASSET_EXT_RE.test(clean)
  );
}

export async function createServer() {
  const PORT = Number(process.env.PORT) || 3000;

  // Django Authentication API Proxy
// Keep this BEFORE express.json() so the request body remains untouched.
  app.use(
    "/api/accounts",
    createProxyMiddleware({
      target: "http://127.0.0.1:8000",
      changeOrigin: true,
      pathRewrite: (path) => `/api/accounts${path}`,
    })
  );

  // Parse JSON bodies for the remaining Express API routes
  app.use(express.json());

  app.use("/api/drive/file", express.raw({ type: "application/octet-stream", limit: "4500kb" }));

  // API Routes delegating to Vercel-compatible serverless functions
  app.get("/api/health", (req, res) => healthHandler(req, res));
  app.post("/api/admin/reset-password", (req, res) => resetPasswordHandler(req, res));
  app.post("/api/planner/suggest", (req, res) => plannerSuggestHandler(req, res));
  app.get("/api/drive/upload-session", (req, res) => driveUploadSessionHandler(req, res));
  app.post("/api/drive/upload-session", (req, res) => driveUploadSessionHandler(req, res));
  app.get("/api/drive/file", (req, res) => driveFileHandler(req, res));
  app.post("/api/drive/file", (req, res) => driveFileHandler(req, res));
  app.delete("/api/drive/file", (req, res) => driveFileHandler(req, res));

  // Vite middleware for development or static serving for production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa",
    });

    app.use('/assets', (req, res, next) => {
      const relPath = (req.path || '').replace(/^\/+/, '');
      const baseAssetsDir = path.resolve(process.cwd(), 'public', 'assets');
      const publicAsset = path.resolve(baseAssetsDir, relPath);
      if (
        publicAsset.startsWith(baseAssetsDir + path.sep) &&
        fs.existsSync(publicAsset) &&
        fs.statSync(publicAsset).isFile()
      ) {
        return next();
      }
      return res.status(404).type('text/plain').send('Asset not found');
    });

    app.use(vite.middlewares);
    app.use('*', async (req, res, next) => {
      if (isStaticAssetRequest(req.path)) {
        return res.status(404).type('text/plain').send('Asset not found');
      }
      const url = req.originalUrl;
      try {
        const indexHtmlPath = path.resolve(process.cwd(), 'index.html');
        if (fs.existsSync(indexHtmlPath)) {
          let template = fs.readFileSync(indexHtmlPath, 'utf-8');
          template = await vite.transformIndexHtml(url, template);
          const earlyShim = `<script>
(function(){
  var o=console.error;console.error=function(){var a=[].slice.call(arguments),s=a.map(function(x){return(x&&(x.stack||x.message))||String(x)}).join(' ');if(s.indexOf('WebSocket')!==-1||s.indexOf('@vite/client')!==-1)return;return o.apply(console,a)};
  if(window.WebSocket){var W=window.WebSocket;window.WebSocket=function(u,p){if(p==='vite-hmr'||(typeof u==='string'&&(u.indexOf('vite-hmr')!==-1||u.indexOf('ais-dev')!==-1||u.indexOf('@vite')!==-1))){return{binaryType:'blob',bufferedAmount:0,extensions:'',protocol:'vite-hmr',readyState:3,url:u,onopen:null,onclose:null,onerror:null,onmessage:null,addEventListener:function(){},removeEventListener:function(){},dispatchEvent:function(){return false},send:function(){},close:function(){}};}return new W(u,p);};window.WebSocket.prototype=W.prototype;window.WebSocket.CONNECTING=0;window.WebSocket.OPEN=1;window.WebSocket.CLOSING=2;window.WebSocket.CLOSED=3;}
})();
</script>`;
          template = template.replace('<head>', '<head>' + earlyShim);
          res.status(200).set({
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache, no-store, must-revalidate'
          }).end(template);
        } else {
          res.status(200).set({
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache, no-store, must-revalidate'
          }).end('<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>CUTMAN</title></head><body><div id="root"></div></body></html>');
        }
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    const indexHtmlPath = path.join(distPath, 'index.html');

    // Serve sw.js with no-cache header
    app.get('/sw.js', (_req, res) => {
      const swPath = path.join(distPath, 'sw.js');
      if (fs.existsSync(swPath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Content-Type', 'application/javascript');
        res.sendFile(swPath);
      } else {
        res.status(404).send('Service worker not found');
      }
    });

    // Serve manifest with correct MIME type
    app.get('/manifest.webmanifest', (_req, res) => {
      const manifestPath = path.join(distPath, 'manifest.webmanifest');
      if (fs.existsSync(manifestPath)) {
        res.setHeader('Content-Type', 'application/manifest+json');
        res.sendFile(manifestPath);
      } else {
        res.status(404).send('Manifest not found');
      }
    });

    app.use('/assets', express.static(path.join(distPath, 'assets'), {
      maxAge: '1y',
      immutable: true
    }));

    app.use(express.static(distPath, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      }
    }));

    app.get('*', (req, res) => {
      if (isStaticAssetRequest(req.path)) {
        return res.status(404).type('text/plain').send('Asset not found');
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
      } else {
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).send('<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>CUTMAN</title></head><body><div id="root"></div></body></html>');
      }
    });
  }

  // Global Express error-handling middleware
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("Express internal server error:", err);
    if (!res.headersSent) {
      res.status(500).json({
        error: "Internal Server Error",
        message: err?.message || String(err),
      });
    }
  });

  // Only bind port when not running in Vercel serverless environment
  if (!process.env.VERCEL) {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  }

  return app;
}

createServer();

export default app;
