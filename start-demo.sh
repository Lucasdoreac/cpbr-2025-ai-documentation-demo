#!/usr/bin/env bash
# Inicia o servidor local da demo (escuta só em 127.0.0.1).
# Nunca encerra processo que não criou: porta ocupada é erro, e só o filho é parado na saída.
# Uso: ./start-demo.sh        (PORT=3001 ./start-demo.sh para outra porta)
set -euo pipefail
cd "$(dirname "$0")"

falhar() { echo "start-demo: $*" >&2; exit 1; }

PORT="${PORT:-3000}"
case "$PORT" in ''|*[!0-9]*) falhar "PORT inválida: use um número de 1 a 65535." ;; esac
{ [ "${#PORT}" -le 5 ] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ]; } || falhar "PORT inválida: use um número de 1 a 65535."
command -v node >/dev/null || falhar "Node.js não encontrado."
[ -d node_modules ] || falhar "dependências ausentes; rode 'npm ci' antes."

# Trava por porta: impede duas execuções simultâneas deste script.
lock="${TMPDIR:-/tmp}/cpbr-demo-$PORT.lock"
mkdir "$lock" 2>/dev/null || falhar "já há um start-demo na porta $PORT (trava: $lock). Se não houver, remova a trava."

filho=""
encerrar() {
    if [ -n "$filho" ] && kill -0 "$filho" 2>/dev/null; then
        kill "$filho" 2>/dev/null || true
        wait "$filho" 2>/dev/null || true
    fi
    rmdir "$lock" 2>/dev/null || true
}
trap encerrar EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Porta ocupada em IPv4 ou IPv6 (localhost pode resolver para qualquer um): não mexer em quem está lá.
node -e '
const net = require("net");
const ocupada = (host) => new Promise((ok) => {
  const s = net.connect({ host, port: Number(process.argv[1]) });
  s.on("connect", () => { s.destroy(); ok(true); });
  s.on("error", () => ok(false));
  s.setTimeout(1000, () => { s.destroy(); ok(true); });
});
Promise.all(["127.0.0.1", "::1"].map(ocupada)).then((r) => process.exit(r.some(Boolean) ? 1 : 0));
' "$PORT" || falhar "a porta $PORT está em uso. Nada foi encerrado; escolha outra com PORT=<número>."

echo "Slides:   http://localhost:$PORT/"
echo "Didática: http://localhost:$PORT/didactic (simulação)"
echo "Viewer:   http://localhost:$PORT/viewer"
echo "Ctrl+C encerra."

PORT="$PORT" node server.js &
filho=$!
status=0
wait "$filho" || status=$?
filho=""
exit "$status"
