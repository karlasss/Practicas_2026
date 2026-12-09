'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, session } = require('electron');
const { configureSessionSecurity, hardenWindow } = require('./security');
const { registerIpcHandlers } = require('./ipc');
const database = require('../services/database');

let mainWindow = null;

/**
 * En la app instalada el .env vive en %APPDATA%\LILITH (editable y fuera del paquete).
 * La primera vez se crea desde la plantilla .env.example (sin contraseña real).
 */
function configureEnvPath() {
  if (process.env.LILITH_ENV_PATH || !app.isPackaged) return;
  const envPath = path.join(app.getPath('userData'), '.env');
  if (!fs.existsSync(envPath)) {
    try {
      fs.mkdirSync(path.dirname(envPath), { recursive: true });
      fs.copyFileSync(path.join(process.resourcesPath, '.env.example'), envPath);
    } catch {
      // Si falla, el diagnóstico de la app indicará que falta el .env
    }
  }
  process.env.LILITH_ENV_PATH = envPath;
}
configureEnvPath();

/**
 * Crea la ventana principal de LILITH con aislamiento estricto de seguridad.
 */
function createMainWindow() {
  const rendererDir = path.resolve(__dirname, '../renderer');
  const indexPath = path.join(rendererDir, 'index.html');
  const indexUrl = pathToFileURL(indexPath).toString();
  const rendererPrefix = pathToFileURL(rendererDir).toString();

  configureSessionSecurity(session.defaultSession, rendererDir);
  registerIpcHandlers(rendererPrefix);

  mainWindow = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 880,
    minHeight: 600,
    backgroundColor: '#151218',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.resolve(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  });

  hardenWindow(mainWindow, indexUrl);

  mainWindow.once('ready-to-show', () => {
    if (!process.argv.includes('--smoke-test')) {
      mainWindow.show();
    }
  });

  if (process.argv.includes('--smoke-test')) {
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        const result = await mainWindow.webContents.executeJavaScript(`
          (async () => {
            const hasRequire = typeof require !== 'undefined';
            const hasProcess = typeof process !== 'undefined';
            const hasApi = typeof window.lilith?.getSystemStatus === 'function'
              && typeof window.lilith?.sendChat === 'function'
              && typeof window.lilith?.stopChat === 'function';
            await new Promise((r) => setTimeout(r, 400));

            const barAi = document.getElementById('bar-ai-status')?.textContent;
            const barModel = document.getElementById('bar-model')?.textContent;
            const barDb = document.getElementById('bar-db-status')?.textContent;

            document.querySelector('[data-view="privacy"]')?.click();
            const privacyActive = document.getElementById('view-privacy')?.classList.contains('active');
            document.querySelector('[data-view="chat"]')?.click();

            let chunks = 0;
            const off = window.lilith.onChatChunk(() => { chunks += 1; });
            const chatRes = await window.lilith.sendChat({
              requestId: 'smoke_ui_chat',
              message: 'Di hola en 5 palabras.',
              history: []
            });
            off();

            const loaded = chatRes?.conversationId
              ? await window.lilith.loadConversation(chatRes.conversationId)
              : null;

            let unconfirmedRejected = false;
            try {
              await window.lilith.saveMemory({ confirmed: false, content: 'No guardar' });
            } catch {
              unconfirmedRejected = true;
            }

            if (chatRes?.conversationId) {
              await window.lilith.deleteConversation(chatRes.conversationId);
            }

            let externalFetchBlocked = false;
            try {
              await fetch('https://example.com');
            } catch {
              externalFetchBlocked = true;
            }

            let unconfirmedClearBlocked = false;
            try {
              await window.lilith.clearAllConversations(false);
            } catch {
              unconfirmedClearBlocked = true;
            }

            const privacyOverview = await window.lilith.getPrivacyOverview();
            const sysStatus = await window.lilith.getSystemStatus();

            return {
              hasRequire,
              hasProcess,
              hasApi,
              barAi,
              barModel,
              barDb,
              privacyActive,
              chunks,
              replyLength: chatRes?.content?.length || 0,
              persistedMsgs: loaded?.messages?.length || 0,
              unconfirmedRejected,
              externalFetchBlocked,
              unconfirmedClearBlocked,
              localOnly: privacyOverview?.localConnectionOnly,
              setupMissingCount: sysStatus?.setupInstructions?.length || 0,
              resources: sysStatus?.resources,
              model: chatRes?.model
            };
          })()
        `);
        console.log('ELECTRON_PHASE7_SMOKE:', JSON.stringify(result, null, 2));
        if (
          result.hasRequire ||
          result.hasProcess ||
          !result.hasApi ||
          !result.privacyActive ||
          result.chunks === 0 ||
          result.replyLength === 0 ||
          result.persistedMsgs !== 2 ||
          !result.unconfirmedRejected ||
          !result.externalFetchBlocked ||
          !result.unconfirmedClearBlocked ||
          !result.localOnly ||
          result.setupMissingCount !== 0
        ) {
          process.exitCode = 1;
        }
      } catch (err) {
        console.error('ELECTRON_SMOKE_TEST_ERROR:', err.message);
        process.exitCode = 1;
      } finally {
        app.quit();
      }
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadFile(indexPath);
}

app.whenReady().then(() => {
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async () => {
  await database.closePool();
});
