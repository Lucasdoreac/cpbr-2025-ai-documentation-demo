// Prova os modos da demo num Chrome headless (Node 22, sem dependências além das do projeto).
// 1. host publicado (demo.test): nada de /socket.io, nenhum 4xx, modo simulado visível;
// 2. localhost sem servidor Socket.IO: continua simulado;
// 3. server.js real: só vira "real" com evento do servidor; fixture em docs/; volta a simulado ao cair.
// Uso: node tests/demo-modos.e2e.mjs   (SO_ESTATICO=1 pula o passo 3; RAIZ troca a pasta servida)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const raiz = process.env.RAIZ || repo;
const FIXTURE = join(repo, 'docs', 'zz-fixture-ci.md');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const estatico = createServer((req, res) => {
  const caminho = decodeURIComponent(req.url.split('?')[0]);
  if (caminho === '/favicon.ico') return res.writeHead(204).end(); // no Pages é o da raiz do domínio
  const arq = join(raiz, caminho === '/' ? 'index.html' : caminho);
  if (caminho.includes('..') || !existsSync(arq) || !statSync(arq).isFile()) return res.writeHead(404).end();
  const tipo = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png' }[extname(arq)];
  res.writeHead(200, tipo ? { 'content-type': tipo } : {}).end(readFileSync(arq));
});
await new Promise((r) => estatico.listen(0, '127.0.0.1', r));
const porta = estatico.address().port;

const perfil = mkdtempSync(join(tmpdir(), 'demo-chrome-'));
const chrome = spawn(process.env.CHROME || 'google-chrome', [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`,
  '--host-resolver-rules=MAP demo.test 127.0.0.1', '--disable-features=HttpsUpgrades', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let servidor;
let ws;

try {
  const endereco = await new Promise((ok, erro) => {
    let texto = '';
    chrome.stderr.on('data', (d) => {
      texto += d;
      const m = texto.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) ok(m[1]);
    });
    chrome.on('error', erro);
    setTimeout(() => erro(new Error('Chrome não abriu')), 20000);
  });
  ws = new WebSocket(endereco);
  await new Promise((ok, erro) => { ws.onopen = ok; ws.onerror = erro; });
  let id = 0;
  const pendentes = new Map();
  const eventos = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) pendentes.get(m.id)?.(m); else eventos.push(m);
  };
  const cdp = (method, params = {}, sessionId) => new Promise((ok, erro) => {
    pendentes.set(++id, (m) => (m.error ? erro(new Error(m.error.message)) : ok(m.result)));
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  async function abrir(url) {
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    await cdp('Network.enable', {}, sessionId);
    await cdp('Page.navigate', { url }, sessionId);
    const ler = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId)).result.value;
    const estado = () => ler(`({ modo: document.body?.dataset.modo, aviso: document.getElementById('modo-demo')?.innerText,
      log: document.getElementById('live-log')?.textContent, docs: Number(document.getElementById('docs-generated')?.textContent) })`);
    const ate = async (rotulo, cond, prazo = 15000) => {
      const fim = Date.now() + prazo;
      let e;
      while (Date.now() < fim) {
        e = await estado();
        if (e && cond(e)) return e;
        await espera(200);
      }
      assert.fail(`${rotulo}: ${JSON.stringify(e)}`);
    };
    const da = (metodo) => eventos.filter((m) => m.sessionId === sessionId && m.method === metodo);
    return { ate, estado, da, fechar: () => cdp('Target.closeTarget', { targetId }) };
  }

  const pub = await abrir(`http://demo.test:${porta}/`);
  await pub.ate('publicado: simulação rotulada', (e) => e.modo === 'simulado' && e.log?.includes('[simulado]'));
  await espera(4000);
  const { aviso } = await pub.estado();
  assert.match(aviso, /simulado.*fictícios/);
  const pedidos = pub.da('Network.requestWillBeSent').map((m) => m.params.request.url);
  assert.ok(pedidos.length > 0, 'nenhuma requisição observada');
  assert.deepEqual(pedidos.filter((u) => u.includes('socket.io/socket.io.js') && u.includes('demo.test')), []);
  const ruins = pub.da('Network.responseReceived').map((m) => m.params.response)
    .filter((r) => r.status >= 400).map((r) => `${r.status} ${r.url}`);
  assert.deepEqual(ruins, []);
  console.log('ok publicado: sem pedido de socket.io, sem 4xx, modo simulado visível');
  await pub.fechar();

  const sem = await abrir(`http://localhost:${porta}/`);
  await sem.ate('localhost sem servidor', (e) => e.log?.includes('[simulado]'));
  await espera(3000);
  assert.equal((await sem.estado()).modo, 'simulado');
  console.log('ok localhost sem Socket.IO: continua simulado');
  await sem.fechar();

  if (!process.env.SO_ESTATICO) {
    const livre = await new Promise((ok) => {
      const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); });
    });
    servidor = spawn('node', ['server.js'], { cwd: repo, env: { ...process.env, PORT: String(livre) }, stdio: 'ignore' });
    for (let i = 0; i < 50; i += 1) {
      if (await fetch(`http://localhost:${livre}/`).then((r) => r.ok, () => false)) break;
      await espera(200);
    }
    const real = await abrir(`http://localhost:${livre}/`);
    const conectado = await real.ate('conexão real', (e) => e.modo === 'real');
    assert.ok(!conectado.log.includes('[simulado]'), 'dados fictícios sobraram no modo real');
    assert.match(conectado.aviso, /dados reais/);
    writeFileSync(FIXTURE, '# fixture de CI\n\nSem dados pessoais.\n');
    await real.ate('evento do arquivo', (e) => e.log.includes('zz-fixture-ci.md') && e.docs >= 1);
    console.log('ok server.js: modo real só com evento; fixture apareceu no log');
    servidor.kill();
    const caiu = await real.ate('queda do servidor', (e) => e.modo === 'simulado');
    assert.match(caiu.aviso, /desconectado.*fictícios/);
    assert.ok(!caiu.log.includes('zz-fixture-ci.md'), 'dado real sobrou no modo simulado');
    console.log('ok queda: volta ao modo simulado, visível');
  }
} finally {
  servidor?.kill();
  ws?.close();
  const saiu = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await Promise.race([saiu, espera(5000)]);
  estatico.closeAllConnections();
  estatico.close();
  rmSync(FIXTURE, { force: true });
  rmSync(perfil, { recursive: true, force: true, maxRetries: 5 });
}
