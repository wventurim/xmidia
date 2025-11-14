const { app, BrowserWindow, ipcMain, Tray, Menu } = require('electron');
const path = require('path');
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const chokidar = require('chokidar');

let mainWindow;
let tray;
let server;
let expressApp;
const PORT = 3000;

// Dados compartilhados
let appData = {
    products: [],
    groups: [],
    balanceType: 'toledo',
    filePath: '',
    lastSync: null,
    visualConfig: {
        logo: null,
        displayTime: 5,
        productsPerPage: 4
    }
};

// Criar servidor Express
function createServer() {
    expressApp = express();
    expressApp.use(cors());
    expressApp.use(express.json({ limit: '50mb' }));

    // Endpoint para obter dados
    expressApp.get('/api/data', (req, res) => {
        res.json(appData);
    });

    // Endpoint para atualizar dados
    expressApp.post('/api/data', (req, res) => {
        appData = req.body;
        saveLocalData();
        res.json({ success: true });
    });

    // Endpoint para status
    expressApp.get('/api/status', (req, res) => {
        res.json({ 
            online: true, 
            lastSync: appData.lastSync,
            productsCount: appData.products.length
        });
    });

    server = expressApp.listen(PORT, '0.0.0.0', () => {
        console.log(`Servidor rodando na porta ${PORT}`);
    });
}

// Monitorar arquivo TXT
let fileWatcher = null;
function startFileWatcher() {
    if (appData.filePath && fs.existsSync(appData.filePath)) {
        if (fileWatcher) {
            fileWatcher.close();
        }

        fileWatcher = chokidar.watch(appData.filePath, {
            persistent: true,
            ignoreInitial: false
        });

        fileWatcher.on('change', () => {
            console.log('Arquivo alterado:', appData.filePath);
            parseAndUpdateFile();
        });
    }
}

function parseAndUpdateFile() {
    if (!appData.filePath || !fs.existsSync(appData.filePath)) return;

    try {
        const content = fs.readFileSync(appData.filePath, 'utf-8');
        const lines = content.split('\n').filter(line => line.trim());
        const newProducts = [];

        if (appData.balanceType === 'toledo') {
            lines.forEach(line => {
                if (line.length >= 21) {
                    const codigo = line.substring(5, 11).trim();
                    const precoStr = line.substring(11, 17).trim();
                    const preco = (parseInt(precoStr) / 100).toFixed(2);
                    const nome = line.substring(20).trim().toUpperCase();

                    if (codigo && nome) {
                        const existingIndex = appData.products.findIndex(p => p.codigo === codigo);
                        
                        if (existingIndex >= 0) {
                            newProducts.push({
                                ...appData.products[existingIndex],
                                nome,
                                preco,
                                nomeTv: appData.products[existingIndex].nomeTv || nome,
                                exibirTv: appData.products[existingIndex].exibirTv !== undefined ? appData.products[existingIndex].exibirTv : true
                            });
                        } else {
                            newProducts.push({
                                codigo,
                                nome,
                                nomeTv: nome,
                                preco,
                                group: '',
                                exibirTv: true
                            });
                        }
                    }
                }
            });
        }

        appData.products = newProducts;
        appData.lastSync = new Date().toISOString();
        saveLocalData();
        
        // Notificar janela
        if (mainWindow) {
            mainWindow.webContents.send('data-updated', appData);
        }

        console.log('Produtos atualizados:', newProducts.length);
    } catch (error) {
        console.error('Erro ao processar arquivo:', error);
    }
}

// Salvar dados localmente
function saveLocalData() {
    const dataPath = path.join(app.getPath('userData'), 'xmidia-data.json');
    fs.writeFileSync(dataPath, JSON.stringify(appData, null, 2));
}

// Carregar dados localmente
function loadLocalData() {
    const dataPath = path.join(app.getPath('userData'), 'xmidia-data.json');
    if (fs.existsSync(dataPath)) {
        try {
            const data = fs.readFileSync(dataPath, 'utf-8');
            appData = JSON.parse(data);
            console.log('Dados carregados:', appData);
        } catch (error) {
            console.error('Erro ao carregar dados:', error);
        }
    }
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        icon: path.join(__dirname, 'assets/icon.png'),
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
        }
    });

    mainWindow.loadFile('index.html');

    mainWindow.on('close', (event) => {
        if (!app.isQuitting) {
            event.preventDefault();
            mainWindow.hide();
        }
        return false;
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

function createTray() {
    tray = new Tray(path.join(__dirname, 'assets/tray-icon.png'));
    
    const contextMenu = Menu.buildFromTemplate([
        {
            label: 'Abrir XMÍDIA',
            click: () => {
                if (mainWindow) {
                    mainWindow.show();
                } else {
                    createWindow();
                }
            }
        },
        {
            label: 'IP do Servidor: ' + getLocalIP() + ':' + PORT,
            enabled: false
        },
        { type: 'separator' },
        {
            label: 'Sair',
            click: () => {
                app.isQuitting = true;
                app.quit();
            }
        }
    ]);

    tray.setContextMenu(contextMenu);
    tray.setToolTip('XMÍDIA Desktop');

    tray.on('click', () => {
        if (mainWindow) {
            mainWindow.show();
        } else {
            createWindow();
        }
    });
}

function getLocalIP() {
    const { networkInterfaces } = require('os');
    const nets = networkInterfaces();
    
    for (const name of Object.keys(nets)) {
        for (const net of nets[name]) {
            if (net.family === 'IPv4' && !net.internal) {
                return net.address;
            }
        }
    }
    return 'localhost';
}

// IPC Handlers
ipcMain.handle('get-data', () => {
    return appData;
});

ipcMain.handle('set-data', (event, data) => {
    appData = data;
    saveLocalData();
    if (data.filePath) {
        startFileWatcher();
    }
    return { success: true };
});

ipcMain.handle('get-server-ip', () => {
    return getLocalIP() + ':' + PORT;
});

// Inicialização
app.whenReady().then(() => {
    loadLocalData();
    createServer();
    createWindow();
    createTray();
    
    if (appData.filePath) {
        startFileWatcher();
    }
});

app.on('window-all-closed', () => {
    // Não fechar o app, apenas minimizar para tray
});

app.on('before-quit', () => {
    if (fileWatcher) {
        fileWatcher.close();
    }
    if (server) {
        server.close();
    }
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});