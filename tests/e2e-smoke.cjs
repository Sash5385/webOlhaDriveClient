// Дим-тест у браузері: застосунок монтується під React 19 без помилок консолі.
// Запуск: npm run build && npx vite preview --port 4173 & node tests/e2e-smoke.cjs
const { chromium, devices } = require("playwright");
(async () => {
  const url = process.env.APP_URL || "http://localhost:4173/";
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const p = await b.newPage({ ...devices["iPhone 15 Pro Max"] });
  const errs = [];
  p.on("pageerror", e => errs.push("pageerror: " + e.message));
  p.on("console", m => { if (m.type() === "error" && !/Failed to load resource|net::ERR|firebase|identitytoolkit|securetoken/i.test(m.text())) errs.push("console: " + m.text()); });
  await p.goto(url, { waitUntil: "load" });
  await p.waitForSelector("#root *", { timeout: 15000 });
  await p.waitForTimeout(1500);
  const txt = (await p.locator("body").innerText()).trim();
  if (txt.length < 5) errs.push("порожній екран");
  const ver = await p.evaluate(() => fetch("/version.json").then(r => r.ok).catch(() => false));
  if (!ver) errs.push("/version.json недоступний");
  await b.close();
  if (errs.length) { console.error(errs.join("\n")); process.exit(1); }
  console.log("ok: застосунок змонтовано, помилок немає");
})();
