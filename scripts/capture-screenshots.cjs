const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

app.disableHardwareAcceleration();

async function delay(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      width: 1440,
      height: 920,
      show: false,
      frame: false,
      backgroundColor: '#000000',
      webPreferences: {
        preload: path.resolve(__dirname, 'mock-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        offscreen: true,
      },
    });

    win.webContents.on('console-message', (event, level, message) => {
      if (level >= 3) console.error(`[Renderer Error]`, message);
    });

    win.webContents.on('did-fail-load', (e, code, desc, url) => {
      console.error('[did-fail-load]', code, desc, url);
    });

    const rendererHtml = path.resolve(__dirname, '../out/renderer/index.html');
    await win.loadFile(rendererHtml);
    await delay(1200);

    const outDir = path.resolve(__dirname, '../docs/screenshots');
    fs.mkdirSync(outDir, { recursive: true });

    // 7. New Thread Interface (default startup view in blackHole theme)
    console.log('Capturing 07-new-thread.png...');
    const imgNewThread = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 920 });
    fs.writeFileSync(path.join(outDir, '07-new-thread.png'), imgNewThread.toPNG());
    console.log('Saved 07-new-thread.png');

    // Open the pinned thread (startup lands on New Thread hero by default)
    await win.webContents.executeJavaScript(`
      (() => {
        const titleSpan = document.querySelector('span[title="SmolCode JSON & Zone A KV Cache"]');
        const threadBtn = titleSpan ? titleSpan.closest('button') : Array.from(document.querySelectorAll('aside.left-sidebar button')).find(
          b => b.textContent && b.textContent.includes('SmolCode JSON')
        );
        if (threadBtn) threadBtn.click();
      })()
    `);
    await delay(600);

    // Expand the tool call steps to showcase SmolCode JSON tool execution & line:hash anchors
    await win.webContents.executeJavaScript(`
      (() => {
        const steps = Array.from(document.querySelectorAll('.ag-step-row'));
        for (const s of steps) {
          const txt = s.textContent || '';
          if (txt.includes('Analyzed') || txt.includes('Edited') || txt.includes('Ran')) {
            s.click();
          }
        }
      })()
    `);
    await delay(250);
    await win.webContents.executeJavaScript(`
      (() => {
        const scroller = Array.from(document.querySelectorAll('div')).find(
          d => d.style && d.style.overflowY === 'auto' && d.className.includes('thread')
        ) || Array.from(document.querySelectorAll('div')).find(
          d => d.style && d.style.overflowY === 'auto' && d.scrollHeight > d.clientHeight
        );
        if (scroller) scroller.scrollTop = 0;
      })()
    `);
    await delay(300);

    // 1. Main Thread (SmolCode JSON tool calls, line:hash anchors, Plan Card, Composer)
    console.log('Capturing 01-main-thread.png...');
    const img1 = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 920 });
    fs.writeFileSync(path.join(outDir, '01-main-thread.png'), img1.toPNG());
    console.log('Saved 01-main-thread.png');

    // Collapse tool steps & scroll to bottom before Swarm screenshot
    await win.webContents.executeJavaScript(`
      (() => {
        const steps = Array.from(document.querySelectorAll('.ag-step-row'));
        for (const s of steps) {
          if (s.getAttribute('aria-expanded') === 'true') s.click();
        }
        const scroller = Array.from(document.querySelectorAll('div')).find(
          d => d.style && d.style.overflowY === 'auto' && d.scrollHeight > d.clientHeight
        );
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
      })()
    `);
    await delay(250);

    // 2. Swarm Mission Control side pane alongside Main Thread
    console.log('Capturing 02-swarm-mission-control.png...');
    await win.webContents.executeJavaScript(`
      (() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const mcBtn = btns.find(b => b.textContent && b.textContent.includes('Mission Control'));
        if (mcBtn) mcBtn.click();
      })()
    `);
    await delay(500);
    const img2 = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 920 });
    fs.writeFileSync(path.join(outDir, '02-swarm-mission-control.png'), img2.toPNG());
    console.log('Saved 02-swarm-mission-control.png');

    // Close Swarm pane
    await win.webContents.executeJavaScript(`
      (() => {
        const closeSwarm = document.querySelector('button[aria-label="Close Swarm pane"]');
        if (closeSwarm) closeSwarm.click();
      })()
    `);
    await delay(250);

    // 3. Settings -> Models & Inference (Tool Call System: SmolCode JSON / Adaptive / Codemode + Hybrid Routing)
    console.log('Capturing 03-models-json-system.png...');
    await win.webContents.executeJavaScript(`
      (() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const settingsBtn = btns.find(b => b.textContent && b.textContent.trim() === 'Settings');
        if (settingsBtn) settingsBtn.click();
      })()
    `);
    await delay(400);
    await win.webContents.executeJavaScript(`
      (() => {
        const navBtns = Array.from(document.querySelectorAll('nav[aria-label="Settings categories"] button'));
        const modelsTab = navBtns.find(b => b.textContent && b.textContent.includes('Models & Inference'));
        if (modelsTab) modelsTab.click();
      })()
    `);
    await delay(400);
    await win.webContents.executeJavaScript(`
      (() => {
        const scroller = Array.from(document.querySelectorAll('div')).find(
          d => d.style && d.style.overflowY === 'auto' && d.scrollHeight > d.clientHeight
        );
        if (scroller) scroller.scrollTop = 180;
      })()
    `);
    await delay(450);
    const img3 = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 920 });
    fs.writeFileSync(path.join(outDir, '03-models-json-system.png'), img3.toPNG());
    console.log('Saved 03-models-json-system.png');

    // 4. MCP Servers Studio (starter integrations + JSON import & scaffolding)
    console.log('Capturing 04-mcp-studio.png...');
    await win.webContents.executeJavaScript(`
      (() => {
        const btns = Array.from(document.querySelectorAll('aside.left-sidebar button'));
        const mcpBtn = btns.find(b => b.textContent && b.textContent.includes('MCP'));
        if (mcpBtn) mcpBtn.click();
      })()
    `);
    await delay(500);
    const img4 = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 920 });
    fs.writeFileSync(path.join(outDir, '04-mcp-studio.png'), img4.toPNG());
    console.log('Saved 04-mcp-studio.png');

    // 5. Return to Thread & open Integrated Terminal Drawer (Ctrl+J)
    console.log('Capturing 05-terminal-workbench.png...');
    await win.webContents.executeJavaScript(`
      (() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const backBtn = btns.find(b => b.textContent && b.textContent.trim() === 'Thread');
        if (backBtn) backBtn.click();
      })()
    `);
    await delay(400);
    await win.webContents.executeJavaScript(`
      (() => {
        const termBtn = document.querySelector('button[aria-label*="terminal" i], button[aria-label*="Terminal" i]');
        if (termBtn) {
          termBtn.click();
        } else {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }));
        }
      })()
    `);
    await delay(900);
    const img5 = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 920 });
    fs.writeFileSync(path.join(outDir, '05-terminal-workbench.png'), img5.toPNG());
    console.log('Saved 05-terminal-workbench.png');

    // 6. Codemode (TS SDK) Thread + Efficiency, Cache & VRAM HUD
    console.log('Capturing 06-codemode-hud.png...');
    await win.webContents.executeJavaScript(`
      (() => {
        const closeTermBtn = document.querySelector('button[aria-label="Close terminal drawer"]');
        if (closeTermBtn) {
          closeTermBtn.click();
        } else {
          const termBtn = document.querySelector('button[aria-label*="terminal" i], button[aria-label*="Terminal" i]');
          if (termBtn) termBtn.click();
        }
      })()
    `);
    await delay(250);
    await win.webContents.executeJavaScript(`
      (() => {
        const titleSpan = document.querySelector('span[title="Codemode TS SDK · Batch Refactors"]');
        const threadBtn = titleSpan ? titleSpan.closest('button') : Array.from(document.querySelectorAll('aside.left-sidebar button')).find(
          b => b.textContent && b.textContent.includes('Codemode TS SDK')
        );
        if (threadBtn) threadBtn.click();
      })()
    `);
    await delay(500);
    await win.webContents.executeJavaScript(`
      (() => {
        const steps = Array.from(document.querySelectorAll('.ag-step-row'));
        for (const s of steps) {
          if ((s.textContent || '').includes('Ran code')) s.click();
        }
        const ctxBtn = document.querySelector('button[aria-label="Inspect context window usage"]');
        if (ctxBtn) ctxBtn.click();
      })()
    `);
    await delay(400);
    const img6 = await win.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 920 });
    fs.writeFileSync(path.join(outDir, '06-codemode-hud.png'), img6.toPNG());
    console.log('Saved 06-codemode-hud.png');

    console.log('All 7 screenshots captured successfully!');
    app.quit();
  } catch (err) {
    console.error('Failed to capture screenshots:', err);
    process.exit(1);
  }
});
