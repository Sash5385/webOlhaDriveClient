import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'

// Термінове оновлення: у src/version.js рядок `export const APP_CRITICAL = true` —
// клієнти перезавантажаться одразу (з анімацією), а не тихо при згортанні.
function readCritical() {
  try {
    return /APP_CRITICAL\s*=\s*true/.test(readFileSync(resolve(__dirname, 'src/version.js'), 'utf8'))
  } catch {
    return false
  }
}

// Single source of truth for the app version (src/version.js)
function readVersion() {
  try {
    const src = readFileSync(resolve(__dirname, 'src/version.js'), 'utf8')
    const m = src.match(/"([^"]+)"/)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

// Emits /version.json (matching src/version.js) and injects an inline guard
// into index.html. The guard runs BEFORE the app bundle, so even a browser
// whose service worker is serving a stale index.html can detect a new deploy,
// tear down the SW + caches, and reload onto fresh code. Checks the version
// immediately, then periodically (every 45s) and on tab-visible, so an
// (Push SW на scope /firebase-push/ НЕ знімаємо: це вбило б підписку на пуші
// після кожного деплою — він оновлюється сам, кеш сторінок він не тримає.)
// already-open session also picks up a new deploy without a manual reload.
function versionGuard() {
  let version = ''
  let overlayJs = ''
  return {
    name: 'olhadrive-client-version-guard',
    buildStart() {
      version = readVersion()
      // Анімація оновлення — окремий читабельний файл, вставляється в HTML інлайном.
      try { overlayJs = readFileSync(resolve(__dirname, 'src/updateOverlay.inline.js'), 'utf8') } catch { overlayJs = '' }
    },
    transformIndexHtml(html) {
      // Тихе оновлення (v05.12): нова версія застосовується, коли застосунок згорнуто/екран
      // погас (або в перші 5с після запуску) — без анімації й без втрати введеного. Після
      // перезавантаження — підпис «Оновлено до vX» на 2с. Термінове оновлення (APP_CRITICAL
      // у src/version.js → version.json.critical) — одразу, з анімацією, як раніше.
      // controllerchange: перше захоплення сторінки service worker'ом (контролера ще не було) — без перезавантаження,
      // інакше на першому візиті сторінка перезавантажувалась і стирала введене (телефон/пароль). Оновлення версії — як раніше.
      const guardJs = String.raw`(function(){
var B=__VER__,t0=Date.now(),pending=null,applying=false;
function key(v){return "vreset_"+v}
function toast(){try{var v=sessionStorage.getItem("upd_done");if(!v||v!==B)return;sessionStorage.removeItem("upd_done");
var show=function(){var el=document.createElement("div");el.textContent="Оновлено до "+B;
el.style.cssText="position:fixed;left:50%;bottom:calc(100px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:2147483000;background:rgba(20,22,28,.92);color:#fff;font:600 13px/1.2 system-ui,sans-serif;padding:8px 14px;border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,.35);pointer-events:none;opacity:0;transition:opacity .3s";
document.body.appendChild(el);setTimeout(function(){el.style.opacity="1"},30);setTimeout(function(){el.style.opacity="0";setTimeout(function(){el.remove()},400)},2000)};
if(document.body)show();else document.addEventListener("DOMContentLoaded",show)}catch(e){}}
function apply(v,loud){if(applying)return;
try{var last=+(sessionStorage.getItem(key(v))||0);if(Date.now()-last<60000)return;sessionStorage.setItem(key(v),String(Date.now()));sessionStorage.setItem("upd_done",v)}catch(e){}
applying=true;var ov=loud&&window.__updOverlay;var anim=ov?ov.show(v):Promise.resolve();
function rl(){location.reload()}var d_=false;function done(){if(d_)return;d_=true;anim.then(rl,rl)}
setTimeout(done,2500);
if("serviceWorker"in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.filter(function(r){return (r.scope||"").indexOf("firebase-push")<0}).map(function(r){return r.unregister()}))})
.then(function(){return window.caches?caches.keys().then(function(ks){return Promise.all(ks.map(function(x){return caches.delete(x)}))}):null}).then(done).catch(done)}else{done()}}
function check(){try{fetch("/version.json?_="+Date.now(),{cache:"no-store"}).then(function(r){return r.json()}).then(function(d){
if(d&&d.version&&d.version!==B){
if(d.critical)apply(d.version,true);
else if(document.visibilityState==="hidden"||Date.now()-t0<5000)apply(d.version,false);
else pending=d.version}
else if("serviceWorker"in navigator){navigator.serviceWorker.getRegistration().then(function(r){return r&&r.update()}).catch(function(){})}
}).catch(function(){})}catch(e){}}
check();setInterval(check,45000);
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden"){if(pending)apply(pending,false)}else check()});
if("serviceWorker"in navigator){var hadCtl=!!navigator.serviceWorker.controller;
navigator.serviceWorker.addEventListener("controllerchange",function(){var o=window.__updOverlay;
if(!hadCtl){hadCtl=true;return}
function rl(){location.reload()}if(hadCtl&&o&&document.visibilityState==="visible"){o.show().then(rl,rl)}else{rl()}})}
toast();
})();`
      const guard = '<script>' + guardJs.replace('__VER__', JSON.stringify(version)) + '</script>'
      // Функція-замінник, а не рядок: у коді анімації може бути "$", який replace трактує спеціально.
      return html.replace('</head>', () => (overlayJs ? '<script>' + overlayJs + '</script>' : '') + guard + '</head>')
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version, ...(readCritical() && { critical: true }) })
      })
    }
  }
}

// Відбиток файлу тренажера: iframe відкриває /trainer/index.html?v=<відбиток>, тож після його оновлення
// учень одразу отримує новий (кеш service worker розрізняє адреси), а без змін — бере з кешу.
function trainerHash() {
  try { return createHash('sha1').update(readFileSync(resolve(__dirname, 'public/trainer/index.html'))).digest('hex').slice(0, 10) } catch { return 'x' }
}

export default defineConfig({
  define: { __TRAINER_V__: JSON.stringify(trainerHash()) },
  build: {
    rollupOptions: {
      output: {
        // Бібліотеки — окремими файлами: вони майже не змінюються між деплоями,
        // тож браузер бере їх з кешу (див. headers /assets/** у firebase.json)
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('/firebase/') || id.includes('/@firebase/')) return 'firebase'
          if (/\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react'
        },
      },
    },
  },
  plugins: [
    react(),
    versionGuard(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'OlhaDrive — Школа водіння',
        short_name: 'OlhaDrive',
        description: 'Онлайн-запис на уроки водіння',
        theme_color: '#ff5a3c',
        background_color: '#1c1d21',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'uk',
        start_url: '/',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        cleanupOutdatedCaches: true,
        // НЕ вмикати skipWaiting/clientsClaim: новий SW тоді перехоплює видиму сторінку одразу, вона
        // перезавантажується, і введене (анкета, повідомлення) зникає. Новий SW чекає, поки застосунок
        // згорнуть: тоді його активує hooks/useAppUpdate.js, а version guard вище перезавантажує сторінку.
        globPatterns: ['**/*.{js,css,html,svg,png,ico}', 'instructor.jpg', 'olhadrive.jpg'],
        // 3D-тренажер (5 МБ) не в предзавантаженні: кешується лише при відкритті (runtimeCaching нижче).
        globIgnores: ['trainer/**', 'og-image.png'], // og-image — лише для соцмереж, у кеш застосунку не потрібен
        navigateFallbackDenylist: [/^\/trainer\//, /^\/cal\//, /^\/api\//, /^\/__\//], // календар (.ics), API і вхід Firebase (/__/auth) — з сервера, не index.html
        runtimeCaching: [
          {
            // Регулярка /^\/trainer\// тут не спрацьовувала (Workbox порівнює її з повною адресою https://…),
            // тому тренажер щоразу завантажувався заново. Тепер — за шляхом.
            urlPattern: ({ url }) => url.origin === self.location.origin && (url.pathname === '/trainer/index.html' || url.pathname === '/trainer/'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'trainer-cache',
              expiration: { maxEntries: 2, maxAgeSeconds: 60 * 60 * 24 * 30 } // 2 — поточна й попередня версії
            }
          },
          {
            // Моделі й текстури тренажера (trainer/a/<хеш>): назва змінюється разом із вмістом — беремо з кешу
            urlPattern: ({ url }) => url.origin === self.location.origin && (url.pathname.startsWith('/trainer/a/') || url.pathname.startsWith('/trainer/a2/')),
            handler: 'CacheFirst',
            options: {
              cacheName: 'trainer-assets',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 90 }
            }
          },
          {
            // Озвучка інспектора: файли з хешем тексту в назві — кешуємо надовго
            urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname.startsWith('/trainer/voice/'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'trainer-voice',
              expiration: { maxEntries: 260, maxAgeSeconds: 60 * 60 * 24 * 30 }
            }
          },
          {
            // за шляхом: регулярка /^\/manifest/ не спрацьовувала (Workbox порівнює її з повною адресою)
            urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname === '/manifest.json',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'manifest-cache',
              expiration: { maxEntries: 1, maxAgeSeconds: 0 }
            }
          },
          {
            urlPattern: /\.(css)$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'css-cache',
              expiration: { maxEntries: 10, maxAgeSeconds: 3600 }
            }
          },
          {
            urlPattern: /^https:\/\/firebasestorage\.googleapis\.com/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'firebase-storage',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 }
            }
          }
        ]
      }
    })
  ],
  server: {
    port: 5173,
    host: true
  }
})
