const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const fs = require('fs');
const path = require('path');
const MarkdownIt = require('markdown-it');

// Servidor local de demonstração: só loopback, só a própria origem, só as rotas declaradas aqui.
const HOST = '127.0.0.1';
const DOCS_DIR = path.join(__dirname, 'docs');
const SRC_DIR = path.join(__dirname, 'src');
const DOC_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.md$/;

const app = express();
const server = http.createServer(app);

// Host precisa ser o loopback desta porta (barra DNS rebinding) e Origin, se vier, a mesma origem.
function pedidoLocal(req) {
    const { port } = server.address();
    const host = req.headers.host;
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(host)) return false;
    const origin = req.headers.origin;
    return origin === undefined || origin === `http://${host}`;
}

const io = socketIo(server, {
    allowRequest: (req, callback) => callback(null, pedidoLocal(req))
});

const md = new MarkdownIt();

// Middleware: nenhum diretório é servido como estático.
app.disable('x-powered-by');
app.use((req, res, next) => {
    if (!pedidoLocal(req)) return res.status(403).json({ error: 'Forbidden' });
    next();
});

// Stats globais
let serverStats = {
    filesMonitored: 0,
    docsGenerated: 0,
    timeSaved: 0,
    connections: 0,
    startTime: new Date()
};

// Garantir diretórios
const ensureDirectories = () => {
    const dirs = [SRC_DIR, DOCS_DIR];
    dirs.forEach(dir => {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    });
};

ensureDirectories();

// Routes
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/stats', (req, res) => {
    const uptime = Math.floor((Date.now() - serverStats.startTime.getTime()) / 1000);
    res.json({
        ...serverStats,
        uptime: uptime,
        uptimeFormatted: formatUptime(uptime)
    });
});

app.get('/api/files', (req, res) => {
    try {
        const srcFiles = getFilesRecursive(SRC_DIR);
        const docFiles = getFilesRecursive(DOCS_DIR);
        
        res.json({
            source: srcFiles,
            documentation: docFiles,
            total: srcFiles.length + docFiles.length
        });
    } catch (error) {
        console.error('Erro ao listar arquivos:', error);
        res.status(500).json({ error: 'Internal error' });
    }
});

app.get('/api/docs/:filename', (req, res) => {
    try {
        const filename = req.params.filename;
        const doc = readDoc(filename);
        if (!doc) return res.status(404).json({ error: 'Documentation not found' });

        res.json({
            filename: filename,
            content: doc.content,
            html: md.render(doc.content),
            lastModified: doc.mtime
        });
    } catch (error) {
        console.error('Erro ao ler documento:', error);
        res.status(500).json({ error: 'Internal error' });
    }
});

app.get('/didactic', (req, res) => {
    res.sendFile(path.join(__dirname, 'didactic-viewer.html'));
});

app.get('/viewer', (req, res) => {
    res.send(`
<!DOCTYPE html>
<html>
<head>
    <title>Docs Viewer local</title>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style>
        body {
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            background: #1a1a1a;
            color: #ffffff;
            margin: 0;
            padding: 20px;
        }
        .header {
            background: linear-gradient(45deg, #00ff88, #8338ec);
            padding: 20px;
            border-radius: 12px;
            margin-bottom: 30px;
            text-align: center;
        }
        .stats {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }
        .stat-card {
            background: rgba(255, 255, 255, 0.1);
            border-radius: 12px;
            padding: 20px;
            text-align: center;
            border: 2px solid #00ff88;
        }
        .stat-number {
            font-size: 2.5em;
            font-weight: bold;
            color: #00ff88;
        }
        .content-area {
            display: grid;
            grid-template-columns: 1fr 2fr;
            gap: 30px;
        }
        .file-list {
            background: rgba(255, 255, 255, 0.05);
            border-radius: 12px;
            padding: 20px;
            max-height: 600px;
            overflow-y: auto;
        }
        .doc-viewer {
            background: rgba(255, 255, 255, 0.05);
            border-radius: 12px;
            padding: 20px;
            max-height: 600px;
            overflow-y: auto;
        }
        .file-item {
            padding: 10px;
            margin: 5px 0;
            background: rgba(131, 56, 236, 0.2);
            border-radius: 8px;
            cursor: pointer;
            border: 1px solid transparent;
            transition: all 0.3s ease;
        }
        .file-item:hover {
            border-color: #00ff88;
            background: rgba(0, 255, 136, 0.2);
        }
        .file-item.active {
            border-color: #00ff88;
            background: rgba(0, 255, 136, 0.3);
        }
        .live-indicator {
            display: inline-block;
            width: 12px;
            height: 12px;
            background: #ff0000;
            border-radius: 50%;
            animation: pulse 2s infinite;
            margin-right: 10px;
        }
        @keyframes pulse {
            0% { opacity: 1; }
            50% { opacity: 0.3; }
            100% { opacity: 1; }
        }
        .activity-log {
            background: #1e1e1e;
            border-radius: 8px;
            padding: 15px;
            margin-top: 20px;
            max-height: 200px;
            overflow-y: auto;
            font-family: 'Courier New', monospace;
            font-size: 0.9em;
        }
        .log-entry {
            margin: 5px 0;
            padding: 5px;
            border-left: 3px solid #00ff88;
            padding-left: 10px;
        }
        .timestamp {
            color: #00ff88;
            margin-right: 10px;
        }
        pre {
            background: #2a2a2a;
            padding: 15px;
            border-radius: 8px;
            overflow-x: auto;
        }
        code {
            background: rgba(255, 255, 255, 0.1);
            padding: 2px 6px;
            border-radius: 4px;
        }
        h1, h2, h3 { color: #00ff88; }
        a { color: #8338ec; }
    </style>
</head>
<body>
    <div class="header">
        <h1><span class="live-indicator"></span>Monitoramento de alterações de arquivos</h1>
        <p>Campus Party Brasil 2025 - servidor local de demonstração</p>
    </div>

    <div class="stats">
        <div class="stat-card">
            <div class="stat-number" id="files-monitored">0</div>
            <div>Eventos em src/ observados</div>
        </div>
        <div class="stat-card">
            <div class="stat-number" id="docs-generated">0</div>
            <div>Eventos em docs/ observados</div>
        </div>
        <div class="stat-card">
            <div class="stat-number" id="connections">0</div>
            <div>Conexões Ativas</div>
        </div>
        <div class="stat-card">
            <div class="stat-number" id="uptime">0s</div>
            <div>Tempo Online</div>
        </div>
    </div>

    <div class="content-area">
        <div class="file-list">
            <h3>📁 Documentação Disponível</h3>
            <div id="file-list-content">
                <p>Carregando arquivos...</p>
            </div>
        </div>
        
        <div class="doc-viewer">
            <h3>📄 Visualizador de Documentos</h3>
            <div id="doc-content">
                <p>Selecione um arquivo na lista para visualizar o documento.</p>
            </div>
        </div>
    </div>

    <div class="activity-log">
        <h3>📊 Log de Atividade em Tempo Real</h3>
        <div id="activity-log"></div>
    </div>

    <script src="/socket.io/socket.io.js"></script>
    <script>
        const socket = io();
        let currentStats = {};

        // Elementos DOM
        const filesMonitoredEl = document.getElementById('files-monitored');
        const docsGeneratedEl = document.getElementById('docs-generated');
        const connectionsEl = document.getElementById('connections');
        const uptimeEl = document.getElementById('uptime');
        const fileListEl = document.getElementById('file-list-content');
        const docContentEl = document.getElementById('doc-content');
        const activityLogEl = document.getElementById('activity-log');

        // Atualizar stats
        function updateStats(stats) {
            currentStats = stats;
            filesMonitoredEl.textContent = stats.filesMonitored || 0;
            docsGeneratedEl.textContent = stats.docsGenerated || 0;
            connectionsEl.textContent = stats.connections || 0;
            uptimeEl.textContent = stats.uptimeFormatted || '0s';
        }

        // Carregar lista de arquivos
        async function loadFileList() {
            try {
                const response = await fetch('/api/files');
                const data = await response.json();
                
                let html = '';
                if (data.documentation && data.documentation.length > 0) {
                    data.documentation.forEach(file => {
                        html += \`<div class="file-item" onclick="loadDocument('\${file.name}')">\${file.name}</div>\`;
                    });
                } else {
                    html = '<p>Nenhum documento em docs/.</p>';
                }
                
                fileListEl.innerHTML = html;
            } catch (error) {
                fileListEl.innerHTML = '<p>Erro ao carregar lista de arquivos</p>';
            }
        }

        // Carregar documento
        async function loadDocument(filename) {
            try {
                const response = await fetch(\`/api/docs/\${filename}\`);
                const data = await response.json();
                
                docContentEl.innerHTML = data.html;
                
                // Marcar como ativo
                document.querySelectorAll('.file-item').forEach(item => {
                    item.classList.remove('active');
                    if (item.textContent === filename) {
                        item.classList.add('active');
                    }
                });
            } catch (error) {
                docContentEl.innerHTML = '<p>Erro ao carregar documento</p>';
            }
        }

        // Adicionar entrada no log
        function addLogEntry(message, type = 'info') {
            const timestamp = new Date().toLocaleTimeString();
            const entry = document.createElement('div');
            entry.className = 'log-entry';
            entry.innerHTML = \`<span class="timestamp">[\${timestamp}]</span> \${message}\`;
            
            activityLogEl.insertBefore(entry, activityLogEl.firstChild);
            
            // Manter apenas 20 entradas
            const entries = activityLogEl.querySelectorAll('.log-entry');
            if (entries.length > 20) {
                entries[entries.length - 1].remove();
            }
        }

        // Socket events
        socket.on('connect', () => {
            addLogEntry('🔗 Conectado ao servidor', 'success');
            loadFileList();
        });

        socket.on('docUpdate', (data) => {
            addLogEntry(\`📝 \${data.filename} atualizado\`, 'update');
            loadFileList(); // Recarregar lista
        });

        socket.on('statsUpdate', (data) => {
            updateStats(data);
        });

        socket.on('fileChange', (data) => {
            addLogEntry(\`🔄 Arquivo modificado: \${data.filename}\`, 'change');
        });

        socket.on('disconnect', () => {
            addLogEntry('❌ Desconectado do servidor', 'error');
        });

        // Carregar stats iniciais
        fetch('/api/stats')
            .then(response => response.json())
            .then(updateStats)
            .catch(console.error);

        // Atualizar stats periodicamente
        setInterval(() => {
            fetch('/api/stats')
                .then(response => response.json())
                .then(updateStats)
                .catch(console.error);
        }, 5000);

        // Carregar lista inicial
        loadFileList();
        
        // Log inicial
        addLogEntry('🚀 Viewer local iniciado');
        addLogEntry('👁️ Monitorando alterações em src/ e docs/');
    </script>
</body>
</html>
    `);
});

// WebSocket para updates em tempo real
io.on('connection', (socket) => {
    serverStats.connections++;
    console.log(`👥 Cliente conectado. Total: ${serverStats.connections}`);
    
    // Enviar stats atuais
    socket.emit('statsUpdate', serverStats);
    
    socket.on('disconnect', () => {
        serverStats.connections--;
        console.log(`👋 Cliente desconectado. Total: ${serverStats.connections}`);
    });
});

// Leitura confinada: nome simples .md, arquivo comum (sem link) dentro de docs/.
function readDoc(filename) {
    if (!DOC_NAME.test(filename)) return null;
    const fullPath = path.join(DOCS_DIR, filename);
    try {
        const stat = fs.lstatSync(fullPath);
        if (!stat.isFile()) return null;
        return { content: fs.readFileSync(fullPath, 'utf8'), mtime: stat.mtime };
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

const isHidden = (relative) => relative.split(path.sep).some(part => part.startsWith('.'));

// Monitorar eventos em docs/ (contagem de eventos do sistema de arquivos, não de geração)
fs.watch(DOCS_DIR, (eventType, filename) => {
    if (!filename || !DOC_NAME.test(filename)) return;
    console.log(`📄 Evento em docs/: ${filename}`);
    serverStats.docsGenerated++;
    io.emit('docUpdate', { filename: filename, timestamp: new Date().toISOString() });
    io.emit('statsUpdate', serverStats);
});

// Monitorar eventos em src/
fs.watch(SRC_DIR, { recursive: true }, (eventType, filename) => {
    if (!filename || isHidden(filename) || !/^[\w./-]+$/.test(filename)) return;
    console.log(`🔄 Evento em src/: ${filename}`);
    serverStats.filesMonitored++;
    io.emit('fileChange', { filename: filename, eventType: eventType, timestamp: new Date().toISOString() });
    io.emit('statsUpdate', serverStats);
});

// Utility functions: ignora ocultos e links simbólicos; devolve caminhos relativos ao projeto.
function getFilesRecursive(dir) {
    const files = [];

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        // só nomes simples: nada oculto nem com caracteres que o viewer interpretaria como HTML
        if (!/^[\w-][\w.-]*$/.test(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...getFilesRecursive(fullPath));
        } else if (entry.isFile()) {
            const stat = fs.statSync(fullPath);
            files.push({
                name: entry.name,
                path: path.relative(__dirname, fullPath).split(path.sep).join('/'),
                size: stat.size,
                modified: stat.mtime
            });
        }
    }

    return files;
}

function formatUptime(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    
    if (hours > 0) {
        return `${hours}h ${minutes}m ${secs}s`;
    } else if (minutes > 0) {
        return `${minutes}m ${secs}s`;
    } else {
        return `${secs}s`;
    }
}

// Erros (ex.: URL malformada) sem pilha nem caminho interno.
app.use((error, req, res, next) => {
    const status = error.status === 400 ? 400 : 500;
    res.status(status).json({ error: status === 400 ? 'Bad request' : 'Internal error' });
});

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('\n🛑 Parando servidor...');
    server.close(() => {
        console.log('✅ Servidor parado com sucesso');
        process.exit(0);
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, HOST, () => {
    console.log('\n🌐 ═══════════════════════════════════════');
    console.log('🚀 AI Documentation Server iniciado!');
    console.log(`📍 URL: http://localhost:${PORT}`);
    console.log(`👁️ Viewer: http://localhost:${PORT}/viewer`);
    console.log(`🎤 Apresentação: http://localhost:${PORT}`);
    console.log('═══════════════════════════════════════\n');
    console.log('🔴 LIVE: Sistema pronto para demonstração!');
    console.log('📁 Monitorando: ./src (código fonte)');
    console.log('📝 Documentos: ./docs');
    console.log('\n💡 Só acessível neste computador. O servidor observa alterações em ./src e ./docs; não gera documentação.\n');
});

module.exports = { app, server, io };