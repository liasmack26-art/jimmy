// JS in der Tablet-WebView ausfuehren (ueber ADB-Forward + Chrome DevTools Protocol).
// Aufruf: node tools/cdp.mjs "document.title"      (vorher: tools/cdp-forward.sh)
const expr = process.argv[2] || 'location.href';
const list = await (await fetch('http://localhost:9222/json')).json();
const page = list.find(p => p.type === 'page') || list[0];
const ws = new WebSocket(page.webSocketDebuggerUrl);
ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate',
  params: { expression: expr, awaitPromise: true, returnByValue: true } }));
ws.onmessage = (m) => { const r = JSON.parse(m.data); if (r.id !== 1) return;
  console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails ?? r, null, 1)); ws.close(); process.exit(0); };
setTimeout(() => { console.error('timeout'); process.exit(1); }, 15000);
