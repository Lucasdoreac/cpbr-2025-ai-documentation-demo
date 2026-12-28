// Prova os modos da demo num Chrome headless (Node 22, sem dependências além das do projeto).
// 1. host publicado (demo.test): nada de /socket.io, nenhum 4xx, modo simulado visível;
// 2. localhost sem servidor Socket.IO: continua simulado;
// 3. server.js real: só vira "real" com evento do servidor; fixture em docs/; volta a simulado ao cair.
// 4. servidor confinado: só loopback, mesma origem e rotas necessárias (lista todas as falhas de uma vez).
// Uso: node tests/demo-modos.e2e.mjs   (SO_ESTATICO=1 pula o passo 3; RAIZ troca a pasta servida)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const raiz = process.env.RAIZ || repo;
// Nomes únicos, criados com 'wx': o teste nunca sobrescreve nem apaga arquivo que já existia.
const marca = `zz-fixture-ci-${process.pid}-${Date.now()}`;
const FIXTURE = join(repo, 'docs', `${marca}.md`);
const ATALHO = join(repo, 'docs', `${marca}-atalho.md`);
const criados = [];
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

// Pedido cru: o caminho vai como está escrito, sem o cliente normalizar "..".
const pedir = (porta, caminho, headers = {}, host = '127.0.0.1') => new Promise((ok) => {
  const req = request({ host, port: porta, path: caminho, headers, timeout: 3000 }, (res) => {
    let corpo = '';
    res.on('data', (d) => { corpo += d; });
    res.on('end', () => ok({ status: res.statusCode, corpo, headers: res.headers }));
  });
  req.on('upgrade', (res, socket) => { socket.destroy(); ok({ status: 101, corpo: '', headers: res.headers }); });
  req.on('timeout', () => req.destroy(new Error('tempo')));
  req.on('error', (e) => ok({ status: e.code || e.message, corpo: '', headers: {} }));
  req.end();
});

async function confinamento(porta) {
  const falhas = [];
  const espero = async (rotulo, esperado, caminho, headers, host) => {
    const r = await pedir(porta, caminho, headers, host);
    if (r.status !== esperado) falhas.push(`${rotulo}: ${caminho} respondeu ${r.status}, esperado ${esperado}`);
    return r;
  };
  for (const c of ['/', '/didactic', '/viewer', '/api/stats', '/api/files', '/api/docs/api.md', '/socket.io/socket.io.js']) {
    await espero('rota necessária', 200, c);
  }
  for (const c of ['/server.js', '/package.json', '/package-lock.json', '/README.md', '/index.html.bak', '/.claude/settings.local.json',
    '/.git/config', '/.gitignore', '/node_modules/express/package.json', '/docs/api.md', '/src/api.js', '/tests/demo-modos.e2e.mjs',
    '/api/docs/..%2Fpackage.json', '/api/docs/..%2FREADME.md', '/api/docs/..%2F..%2F..%2Fetc%2Fpasswd', '/api/docs/%2e%2e',
    '/api/docs/.env', '/api/docs/activity.json', '/api/docs/nao-existe.md']) {
    await espero('fora da lista', 404, c);
  }
  symlinkSync(join(repo, 'README.md'), ATALHO);
  criados.push(ATALHO);
  await espero('link para fora de docs', 404, `/api/docs/${marca}-atalho.md`);
  const lista = JSON.parse((await pedir(porta, '/api/files')).corpo);
  for (const f of [...lista.source, ...lista.documentation]) {
    if (!/^(src|docs)\/[^.]/.test(f.path) || f.name.startsWith('.') || f.name.includes('atalho')) falhas.push(`lista expõe: ${f.path}`);
  }
  const ruim = await espero('URL malformada', 400, '/api/docs/%E0%A4%A');
  if (/node_modules|at .*\.js|Error:/.test(ruim.corpo)) falhas.push('erro expõe detalhe interno');

  const mesma = { Origin: `http://127.0.0.1:${porta}` };
  const alheia = { Origin: 'http://outro.example' };
  await espero('Host alheio (DNS rebinding)', 403, '/api/files', { Host: 'outro.example' });
  await espero('Origin alheia na API', 403, '/api/files', alheia);
  await espero('mesma origem na API', 200, '/api/files', mesma);
  const hs = '/socket.io/?EIO=4&transport=polling';
  await espero('mesma origem no Socket.IO', 200, hs, mesma);
  const cruzado = await espero('Origin alheia no Socket.IO', 403, hs, alheia);
  if (cruzado.headers['access-control-allow-origin']) falhas.push('Socket.IO manda cabeçalho CORS');
  const ws = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' };
  const up = await pedir(porta, '/socket.io/?EIO=4&transport=websocket', { ...ws, ...alheia });
  if (up.status === 101) falhas.push('WebSocket de outra origem foi aceito');

  const externo = Object.values(networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal);
  if (!externo) falhas.push('runner sem IPv4 externo para provar o loopback');
  else {
    const r = await new Promise((ok) => {
      const s = connect({ host: externo.address, port: porta, timeout: 2000 });
      s.on('connect', () => { s.destroy(); ok('conectou'); });
      s.on('timeout', () => { s.destroy(); ok('tempo'); });
      s.on('error', (e) => ok(e.code));
    });
    if (r !== 'ECONNREFUSED') falhas.push(`porta alcançável fora do loopback (${r})`);
  }
  assert.deepEqual(falhas, []);
  console.log('ok confinamento: loopback, mesma origem, só as rotas necessárias, sem link nem caminho para fora');
}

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
    const texto = (seletor) => ler(`document.querySelector(${JSON.stringify(seletor)})?.textContent`);
    return { ate, estado, texto, da, fechar: () => cdp('Target.closeTarget', { targetId }) };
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
    await confinamento(livre);
    assert.match(conectado.aviso, /monitoramento de alterações de arquivos/);
    const rotulos = await real.texto('#live-stats');
    assert.match(rotulos, /Eventos em src\/ observados[\s\S]*Eventos em docs\/ observados[\s\S]*não medido/);
    assert.doesNotMatch(rotulos, /Gerados|Economizado/);
    writeFileSync(FIXTURE, '# fixture de CI\n\nSem dados pessoais.\n', { flag: 'wx' });
    criados.push(FIXTURE);
    await real.ate('evento do arquivo', (e) => e.log.includes(`${marca}.md`) && e.docs >= 1);
    console.log('ok server.js: modo real só com evento; fixture apareceu no log');
    servidor.kill();
    const caiu = await real.ate('queda do servidor', (e) => e.modo === 'simulado');
    assert.match(caiu.aviso, /desconectado.*fictícios/);
    assert.ok(!caiu.log.includes(marca), 'dado real sobrou no modo simulado');
    console.log('ok queda: volta ao modo simulado, visível');
  }
} finally {
  servidor?.kill();
  const saiu = chrome.exitCode !== null || chrome.signalCode !== null
    ? Promise.resolve() : new Promise((r) => chrome.once('exit', r));
  if (ws?.readyState === 1) ws.send(JSON.stringify({ id: 0, method: 'Browser.close' }));
  await Promise.race([saiu, espera(5000)]);
  ws?.close();
  if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill();
  await Promise.race([saiu, espera(5000)]);
  estatico.closeAllConnections();
  estatico.close();
  for (const arquivo of criados) rmSync(arquivo, { force: true });
  // Filhos do Chrome podem gravar no perfil depois da saída: a limpeza não pode esconder a falha do teste.
  try { rmSync(perfil, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.warn(`perfil temporário não removido: ${e.code}`); }
}
