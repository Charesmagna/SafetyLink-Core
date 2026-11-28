const { app, BrowserWindow, shell } = require('electron');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const WORKER_API_ORIGIN = 'https://safetylink-api.tshilidzi-mukwevho54.workers.dev';
const DIST_DIR = path.join(__dirname, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

let localServer = null;

function proxyApiRequest(req, res) {
  const targetUrl = new URL(req.url, WORKER_API_ORIGIN);
  const headers = { ...req.headers, host: targetUrl.host };
  delete headers.origin;
  delete headers.referer;

  const proxyReq = https.request(
    targetUrl,
    { method: req.method, headers, timeout: 20000 },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );
  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Backend unreachable', detail: err.message }));
    }
  });
  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (!res.headersSent) {
      res.writeHead(504, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Backend timeout' }));
    }
  });
  req.pipe(proxyReq);
}

function startLocalAppServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawUrl = req.url || '/';
      if (rawUrl.startsWith('/api/') || rawUrl.startsWith('/download/')) {
        return proxyApiRequest(req, res);
      }

      const urlPath = rawUrl.split('?')[0];
      const safeRel = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(DIST_DIR, safeRel === '/' || safeRel === '\\' ? 'index.html' : safeRel);

      if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html');
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      localServer = server;
      resolve(addr.port);
    });
  });
}

function resolveAppIcon() {
  const candidates = [
    path.join(DIST_DIR, 'logos', 'Safety_Link_Logo_Transparent.png'),
    path.join(DIST_DIR, 'icon-512.png'),
    path.join(DIST_DIR, 'logo.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function createWindow() {
  const port = await startLocalAppServer();
  const appUrl = `http://localhost:${port}/`;

  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'SafetyLink Command Desk',
    backgroundColor: '#071124',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
    icon: resolveAppIcon(),
  });

  win.setMenuBarVisibility(false);

  // Allow Google / Firebase OAuth popups inside Electron, open other external links in default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    const isAuthPopup =
      /^https:\/\/(accounts\.google\.com|apis\.google\.com|safetylink-99e56\.firebaseapp\.com|safetylink-99e56\.web\.app)\b/i.test(url) ||
      url.startsWith(`http://localhost:${port}`);
    if (isAuthPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  win.loadURL(appUrl);
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (localServer) {
    try { localServer.close(); } catch {}
    localServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
