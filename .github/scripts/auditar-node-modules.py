"""Cada arquivo versionado em node_modules é igual ao do tarball publicado no registry?"""
import base64, collections, hashlib, io, json, re, subprocess, sys, tarfile, urllib.request
from concurrent.futures import ThreadPoolExecutor

def git(*a):
    return subprocess.check_output(['git', *a])

rastreados = {}
for item in git('ls-files', '-s', '-z', '--', 'node_modules').split(b'\0'):
    if item:
        meta, caminho = item.split(b'\t', 1)
        modo, sha, _ = meta.split()
        rastreados[caminho.decode()] = (modo.decode(), sha.decode())

lock = json.load(open('package-lock.json'))['packages']
RAIZ = re.compile(r'^((?:node_modules/(?:@[^/]+/)?[^/]+/)*node_modules/(?:@[^/]+/)?[^/]+)/package\.json$')
pacotes = {m.group(1): json.loads(git('cat-file', 'blob', rastreados[c][1])) for c in rastreados if (m := RAIZ.match(c))}

def blob(dados):
    return hashlib.sha1(b'blob %d\0' % len(dados) + dados).hexdigest()

def baixar(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read()

def tarball(item):
    pasta, pj = item
    nome = pasta.rsplit('node_modules/', 1)[1]
    nome_real, versao = pj.get('name', nome), pj.get('version')
    entrada = lock.get(pasta, {})
    no_lock = entrada.get('version') == versao
    try:
        if no_lock and entrada.get('integrity'):
            url, integridade = entrada['resolved'], entrada['integrity']
        else:
            dist = json.loads(baixar(f'https://registry.npmjs.org/{nome_real}/{versao}'))['dist']
            url, integridade = dist['tarball'], dist['integrity']
        dados = baixar(url)
        alg, esperado = integridade.split()[0].split('-', 1)
        assert base64.b64encode(hashlib.new(alg, dados).digest()).decode() == esperado, 'integridade'
        arquivos = {}
        with tarfile.open(fileobj=io.BytesIO(dados), mode='r:gz') as t:
            for m in t.getmembers():
                if m.isfile():
                    arquivos[m.name.split('/', 1)[1]] = t.extractfile(m).read()
        return pasta, no_lock, arquivos, None
    except Exception as e:
        return pasta, no_lock, {}, f'{type(e).__name__}: {e}'

with ThreadPoolExecutor(8) as ex:
    baixados = {r[0]: r for r in ex.map(tarball, pacotes.items())}

def sem_metadados(dados):
    return {k: v for k, v in json.loads(dados).items() if not k.startswith('_')}

classes = collections.defaultdict(list)
for caminho, (modo, sha) in rastreados.items():
    pasta = max((p for p in pacotes if caminho.startswith(p + '/')), key=len, default=None)
    if pasta is None:
        npm = caminho == 'node_modules/.package-lock.json' or '/.bin/' in caminho
        classes['gerado pelo npm (.bin, .package-lock.json)' if npm else 'NAO COMPROVADO: fora de pacote'].append(caminho)
        continue
    _, _, arquivos, erro = baixados[pasta]
    rel = caminho[len(pasta) + 1:]
    if erro:
        classes['NAO COMPROVADO: tarball indisponível'].append(caminho)
    elif rel not in arquivos:
        classes['NAO COMPROVADO: não existe no tarball'].append(caminho)
    elif blob(arquivos[rel]) == sha:
        classes['idêntico ao tarball'].append(caminho)
    else:
        local = git('cat-file', 'blob', sha)
        if local.replace(b'\r\n', b'\n') == arquivos[rel].replace(b'\r\n', b'\n'):
            classes['só fim de linha'].append(caminho)
        elif rel == 'package.json' and sem_metadados(local) == sem_metadados(arquivos[rel]):
            classes['só metadados _ do npm'].append(caminho)
        else:
            classes['NAO COMPROVADO: conteúdo diferente'].append(caminho)

print(f'arquivos versionados: {len(rastreados)}; pacotes: {len(pacotes)}')
for nome, lista in sorted(classes.items()):
    print(f'{len(lista):6d}  {nome}')
    if nome.startswith('NAO'):
        print('\n'.join(f'          {c}' for c in sorted(lista)[:60]))
for pasta, (_, no_lock, _, erro) in sorted(baixados.items()):
    if erro:
        print(f'falha: {pasta}: {erro}')
    elif not no_lock:
        print(f'fora do lock (versão diferente ou ausente), baixado do registry: {pasta}@{pacotes[pasta].get("version")}')
exit(1 if any(n.startswith('NAO') for n in classes) else 0)
