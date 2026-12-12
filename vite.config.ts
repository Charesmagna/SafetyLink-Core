import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'fs';
import path from 'path';

const isLite = process.env.VITE_APP_FLAVOR === 'lite';

const LITE_PUBLIC_ALLOWLIST = [
  'favicon.ico',
  'favicon.svg',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable.png',
  'sl-shield.svg',
  'official_safetylink_logo.svg',
  'version.json',
  'media/kleva_logo/IMG_20260703_235254.svg',
];

export default defineConfig({
  publicDir: isLite ? false : 'public',
  css: { postcss: "./postcss.config.cjs" },
  plugins: [
    {
      name: 'safetylink-lite-flavor',
      enforce: 'pre',
      resolveId(source, importer) {
        if (isLite && source === './CoreRoot' && importer && importer.replace(/\\/g, '/').endsWith('/src/main.tsx')) {
          return path.resolve(process.cwd(), 'src/lite/LiteRoot.tsx');
        }
        return null;
      },
      transformIndexHtml(html: string) {
        if (!isLite) return html;
        return html
          .replace(/<title>.*?<\/title>/, '<title>SafetyLink Lite – Minimal Emergency SOS</title>')
          .replace(/<meta name="application-name" content="SafetyLink" \/>/, '<meta name="application-name" content="SafetyLink Lite" />')
          .replace(/<meta name="apple-mobile-web-app-title" content="SafetyLink" \/>/, '<meta name="apple-mobile-web-app-title" content="SafetyLink Lite" />')
          .replace(/<script[^>]*adsbygoogle[^>]*><\/script>\s*/g, '')
          .replace(/<script[^>]*paystack[^>]*><\/script>\s*/g, '')
          .replace(/<link[^>]*leaflet\.css[^>]*>\s*/g, '')
          .replace(/<noscript><link[^>]*leaflet\.css[^>]*><\/noscript>\s*/g, '')
          .replace('INITIALIZING SAFETYLINK', 'SAFETYLINK LITE');
      },
      closeBundle() {
        if (!isLite) return;
        const pubDir = path.resolve(process.cwd(), 'public');
        const distDir = path.resolve(process.cwd(), 'dist');
        for (const rel of LITE_PUBLIC_ALLOWLIST) {
          const src = path.join(pubDir, rel);
          const dest = path.join(distDir, rel);
          if (fs.existsSync(src)) {
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(src, dest);
          }
        }
      },
    },
    react(),
    {
      name: 'add-cfasync-false',
      enforce: 'post',
      transformIndexHtml: {
        order: 'post',
        handler(html: string) {
          return html.replace(/<script (?!data-cfasync="false")/g, '<script data-cfasync="false" ');
        }
      },
      closeBundle() {
        const indexPath = path.resolve(process.cwd(), 'dist/index.html');
        if (fs.existsSync(indexPath)) {
          let html = fs.readFileSync(indexPath, 'utf-8');
          html = html.replace(/<script (?!data-cfasync="false")/g, '<script data-cfasync="false" ');
          fs.writeFileSync(indexPath, html);
        }
      }
    },
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
        maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//, /^\/webhook\//, /^\/download\//],
      },
      manifest: {
        name: isLite ? 'SafetyLink Lite' : 'SafetyLink Core',
        short_name: isLite ? 'SafetyLink Lite' : 'SafetyLink',
        description: isLite
          ? 'SafetyLink Lite — Minimal, Ultra-Fast Personal Emergency Alert Shield'
          : 'SafetyLink Secure Emergency Alert Platform',
        theme_color: '#020617',
        background_color: '#020617',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {
            src: '/sl-shield.svg',
            sizes: 'any',
            type: 'image/svg+xml'
          },
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png'
          }
        ]
      }
    })
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('firebase')) return 'firebase';
            if (id.includes('lucide-react')) return 'icons';
            if (id.includes('@capacitor')) return 'capacitor';
            return 'vendor';
          }
        }
      }
    }
  }
});
