// start-demo.sh não encerra processo alheio e para só o que criou. Uso (CI): node --test tests/start-demo.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), 'start-demo-'));
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const trava = (porta) => join(tmp, `cpbr-demo-${porta}.lock`);

const escutar = (host, port = 0) => new Promise((ok, erro) => {
  const s = createServer((c) => c.end());
  s.on('error', erro);
  s.listen(port, host, () => ok(s));
});
const aceita = (port, host = '127.0.0.1') => new Promise((ok) => {
  const s = connect({ host, port });
  s.on('connect', () => { s.destroy(); ok(true); });
  s.on('error', () => ok(false));
});
async function portaLivre() {
  const s = await escutar('127.0.0.1');
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}
function rodar(porta) {
  // grupo próprio: permite simular Ctrl+C sem atingir o executor do teste
  const p = spawn('bash', ['start-demo.sh'], { cwd: repo, detached: true, env: { ...process.env, PORT: String(porta), TMPDIR: tmp } });
  let saida = '';
  p.stdout.on('data', (d) => { saida += d; });
  p.stderr.on('data', (d) => { saida += d; });
  const fim = new Promise((ok) => p.on('close', (codigo, sinal) => ok({ codigo, sinal, saida })));
  return { p, fim };
}
const prazo = (promessa) => Promise.race([promessa, espera(10000).then(() => assert.fail('não terminou'))]);
async function subiu(porta) {
  for (let i = 0; i < 50; i += 1) {
    if (await aceita(porta)) return;
    await espera(200);
  }
  assert.fail('servidor não subiu');
}

for (const host of ['127.0.0.1', '0.0.0.0', '::1']) {
  test(`porta ocupada em ${host}: falha e o dono continua atendendo`, async () => {
    const dono = await escutar(host);
    const { port } = dono.address();
    try {
      const r = await prazo(rodar(port).fim);
      assert.equal(r.codigo, 1, r.saida);
      assert.match(r.saida, /está em uso/);
      assert.ok(await aceita(port, host === '::1' ? '::1' : '127.0.0.1'), 'o dono da porta caiu');
      assert.ok(!existsSync(trava(port)), 'trava sobrou');
    } finally {
      dono.close();
    }
  });
}

for (const porta of ['abc', '0', '70000', '30 00']) {
  test(`PORT inválida (${porta}): falha`, async () => {
    const r = await prazo(rodar(porta).fim);
    assert.equal(r.codigo, 1, r.saida);
    assert.match(r.saida, /PORT inválida/);
  });
}

test('trava que o script não criou: falha e não a remove', async () => {
  const porta = await portaLivre();
  mkdirSync(trava(porta));
  const r = await prazo(rodar(porta).fim);
  assert.equal(r.codigo, 1, r.saida);
  assert.ok(existsSync(trava(porta)));
});

for (const [nome, sinal, codigo] of [['SIGTERM', (p) => p.kill('SIGTERM'), 143], ['Ctrl+C', (p) => process.kill(-p.pid, 'SIGINT'), 130]]) {
  test(`${nome}: para só o próprio servidor; segunda execução não derruba a primeira`, async () => {
    const porta = await portaLivre();
    const alheio = spawn('sleep', ['60']);
    const primeira = rodar(porta);
    try {
      await subiu(porta);
      const segunda = await prazo(rodar(porta).fim);
      assert.equal(segunda.codigo, 1, segunda.saida);
      assert.ok(await aceita(porta), 'a primeira caiu');
      sinal(primeira.p);
      const r = await prazo(primeira.fim);
      assert.equal(r.codigo, codigo, r.saida);
      assert.equal(await aceita(porta), false, 'servidor continuou no ar');
      assert.ok(!existsSync(trava(porta)), 'trava sobrou');
      assert.equal(alheio.exitCode ?? alheio.signalCode, null, 'processo alheio foi encerrado');
    } finally {
      alheio.kill();
      if (primeira.p.exitCode === null && primeira.p.signalCode === null) primeira.p.kill('SIGTERM');
    }
  });
}

test('páginas com números sem medição trazem o rótulo', () => {
  for (const arquivo of ['index.html', 'didactic-viewer.html']) {
    const html = readFileSync(join(repo, arquivo), 'utf8');
    assert.match(html, /class="aviso-historico" role="note">[^<]*sem medição/, arquivo);
    assert.doesNotMatch(html, /ROI Comprovado|se paga em menos|AO VIVO\s*<\/h2>/, arquivo);
  }
});
