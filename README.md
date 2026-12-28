# Demo de documentação em tempo real (Campus Party Brasil 2025)

Material de apresentação sobre documentação de software com apoio de IA: slides, um visualizador local e um servidor que mostra alterações de arquivos.

**Site:** <https://lucasdoreac.github.io/cpbr-2025-ai-documentation-demo/> — a atividade exibida ali é **simulada, com dados fictícios**.

## O que é e o que não é

- O site publicado é estático: slides e uma simulação rotulada.
- O servidor local (`server.js`) faz **monitoramento de alterações de arquivos** em `src/` e `docs/`. Ele **não gera documentação**, não chama nenhum modelo de IA e não mede tempo ou economia.
- Os números e afirmações de desempenho nos slides e na versão didática são material de apresentação, **sem medição neste repositório**.
- `./start-demo.sh` (depois de `npm ci`) sobe o mesmo servidor. Se a porta estiver em uso, ele falha sem encerrar nada; ao sair, para só o servidor que criou.
- Os outros roteiros de apresentação automatizada (`*.sh`, `presentation-maestro.js`, `*-presentation*.js`) são históricos, dependem da máquina e das ferramentas de quem apresentou e não são testados pelo CI. Leia-os antes de executar.

## Rodar localmente

Requer Node.js com npm (o CI usa Node 22).

```bash
git clone https://github.com/Lucasdoreac/cpbr-2025-ai-documentation-demo.git
cd cpbr-2025-ai-documentation-demo
npm ci && npm start
```

Depois abra, neste computador:

| Endereço | Conteúdo |
|---|---|
| <http://localhost:3000/> | slides |
| <http://localhost:3000/didactic> | versão didática (simulação) |
| <http://localhost:3000/viewer> | visualizador dos arquivos de `docs/` |

`PORT` muda a porta. `Ctrl+C` encerra.

## Limites do servidor local

- Escuta só em `127.0.0.1`. Recusa `Host` que não seja `localhost`/`127.0.0.1` nessa porta e `Origin` de outro site, também no Socket.IO.
- Serve apenas `/`, `/didactic`, `/viewer`, `/api/stats`, `/api/files`, `/api/docs/<nome>.md` e o cliente Socket.IO. Nenhuma pasta é publicada como arquivo estático.
- Uma gravação pode gerar mais de um evento; a contagem é de eventos observados.
- Sem autenticação: qualquer programa ou usuário deste computador pode consultá-lo. Não o exponha por proxy, túnel ou redirecionamento de porta, e não coloque dados sensíveis em `src/` ou `docs/`.
- Não há imagem Docker publicada nem suporte a Docker: dentro de um contêiner, o bind em loopback não é alcançável por `-p`.

## Testes

[`tests/demo-modos.e2e.mjs`](tests/demo-modos.e2e.mjs) roda no [GitHub Actions](https://github.com/Lucasdoreac/cpbr-2025-ai-documentation-demo/actions/workflows/testes.yml) e cobre cinco casos: site publicado sem pedido de Socket.IO, localhost sem servidor, confinamento do servidor, modo real após evento de arquivo e volta à simulação quando o servidor cai.

## Licença

[MIT](LICENSE).
