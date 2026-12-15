// 人物素材预览：npm i -D playwright && npx playwright install chromium，然后 node tests/preview-mascot.cjs（也可用 PLAYWRIGHT_PATH / CHROME_PATH 指定）
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
(async () => {
  const svg = fs.readFileSync(path.join(__dirname, '../assets/mascot.svg'), 'utf8');
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  const page = await browser.newPage({ viewport: { width: 1360, height: 720 }, deviceScaleFactor: 1 });
  const moods = [['idle', 0.08, '待机'], ['listening', 0.15, '聆听'], ['thinking', 0.08, '思考'], ['speaking', 0.85, '说话'], ['needs', 0.15, '等你确认'], ['error', 0.1, '出错']];
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#eef3ff;font-family:-apple-system,'PingFang SC',sans-serif">
    <div style="padding:18px 24px;font-size:18px;font-weight:700;color:#23306b">大肥鱼 · 蓝发鲸鱼女仆 表情/口型状态预览</div>
    <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:10px;padding:0 18px">
    ${moods.map(([m, t, label]) => `<div style="min-width:0;box-sizing:border-box;background:linear-gradient(180deg,#ffffff,#e8efff);border:1px solid #cdd9ff;border-radius:20px;padding:6px 4px 8px;text-align:center"><div style="--bf-talk:${t};height:260px">${svg.replace('data-mood="idle"', `data-mood="${m}"`)}</div><div style="font-weight:700;color:#3349b8;font-size:14px">${label} · ${m}</div></div>`).join('')}
    </div><div style="padding:8px 24px;color:#596793;font-size:12px">说话状态中嘴巴随 --bf-talk（0~1）开合；正式版由 TTS 播放时的实时音量驱动。</div>
  </body></html>`);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(__dirname, '../docs/assets/mascot-states.png') });
  // 单张大图
  await page.setViewportSize({ width: 620, height: 700 });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:radial-gradient(circle at 50% 35%,#ffffff,#dbe6ff 75%);display:flex;align-items:center;justify-content:center;height:100vh">${svg}</body></html>`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(__dirname, '../docs/assets/mascot-big.png') });
  await browser.close();
})();
