'use strict';

const path = require('path');
const { fileURLToPath } = require('url');

const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

/**
 * Aplica políticas estrictas de seguridad al BrowserWindow y a la sesión de Electron:
 * bloquea permisos del navegador, inyecta CSP y bloquea cualquier petición externa fuera de file://.
 * @param {import('electron').Session} ses
 * @param {string} rendererRoot Ruta absoluta permitida para navegación local
 */
function configureSessionSecurity(ses, rendererRoot) {
  const normalizedRoot = path.resolve(rendererRoot).toLowerCase();

  ses.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  ses.setPermissionCheckHandler(() => false);

  ses.webRequest.onBeforeRequest((details, callback) => {
    let allowed = details.url.startsWith('devtools://');
    if (!allowed && details.url.startsWith('file://')) {
      try {
        const requestedPath = path.resolve(fileURLToPath(new URL(details.url))).toLowerCase();
        const relativePath = path.relative(normalizedRoot, requestedPath);
        allowed = relativePath === '' || (
          relativePath !== '..' &&
          !relativePath.startsWith(`..${path.sep}`) &&
          !path.isAbsolute(relativePath)
        );
      } catch {
        allowed = false;
      }
    }
    callback({ cancel: !allowed });
  });

  ses.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [STRICT_CSP]
      }
    });
  });

  return normalizedRoot;
}

/**
 * Protege una ventana contra navegación externa, popups y apertura de enlaces.
 * @param {import('electron').BrowserWindow} win
 * @param {string} rendererEntryUrl URL file:// autorizada del renderer
 */
function hardenWindow(win, rendererEntryUrl) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl !== rendererEntryUrl) {
      event.preventDefault();
    }
  });

  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}

/**
 * Valida que una petición IPC provenga del marco principal de la aplicación local.
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {string} expectedPrefix Prefijo file:// esperado del renderer
 * @returns {boolean}
 */
function isTrustedIpcSender(event, expectedPrefix) {
  const senderUrl = event?.senderFrame?.url || '';
  const trustedPrefix = expectedPrefix.endsWith('/') ? expectedPrefix : `${expectedPrefix}/`;
  return senderUrl.startsWith(trustedPrefix);
}

module.exports = {
  STRICT_CSP,
  configureSessionSecurity,
  hardenWindow,
  isTrustedIpcSender
};
