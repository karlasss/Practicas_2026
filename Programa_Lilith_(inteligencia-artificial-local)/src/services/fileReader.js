'use strict';

const fs = require('fs');
const path = require('path');

const ALLOWED_EXTENSIONS = new Set(['.txt', '.md']);
const DEFAULT_MAX_FILE_BYTES = 512 * 1024; // 512 KB
// Tope de caracteres que se envían al modelo. Debe caber en el contexto mínimo (4096 tokens)
// que Lilith usa cuando hay un documento adjunto (ver ollama.js).
const MAX_MODEL_CHARS = 9000;

// Firmas de formatos binarios que no deben aceptarse aunque la extensión sea .txt/.md
const BINARY_SIGNATURES = [
  { name: 'PDF', bytes: Buffer.from('%PDF-') },
  { name: 'ZIP/DOCX/XLSX', bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04]) },
  { name: 'PNG', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  { name: 'JPEG', bytes: Buffer.from([0xff, 0xd8, 0xff]) },
  { name: 'GIF', bytes: Buffer.from('GIF8') },
  { name: 'OLE/DOC', bytes: Buffer.from([0xd0, 0xcf, 0x11, 0xe0]) }
];

/**
 * Obtiene el límite máximo configurado para archivos locales.
 * @returns {number}
 */
function getMaxFileBytes() {
  const parsed = Number.parseInt(process.env.LILITH_MAX_FILE_BYTES || '', 10);
  if (Number.isInteger(parsed) && parsed >= 1024 && parsed <= 2 * 1024 * 1024) {
    return parsed;
  }
  return DEFAULT_MAX_FILE_BYTES;
}

/**
 * Indica si un nombre de archivo tiene una extensión permitida (.txt o .md).
 * @param {string} fileName
 * @returns {boolean}
 */
function isAllowedFileName(fileName) {
  if (typeof fileName !== 'string' || !fileName) return false;
  return ALLOWED_EXTENSIONS.has(path.extname(fileName).trim().toLowerCase());
}

/**
 * Decodifica los bytes de un archivo de texto: UTF-8 (con o sin BOM), UTF-16 con BOM,
 * y como último recurso Windows-1252 (archivos "ANSI" creados con el Bloc de notas antiguo).
 * @param {Buffer} buffer
 * @returns {string}
 */
function decodeText(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }

  let start = 0;
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    start = 3;
  }
  const body = buffer.subarray(start);

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return new TextDecoder('windows-1252').decode(body);
  }
}

/**
 * Lee de forma estricta y segura un archivo TXT o MD seleccionado explícitamente por el usuario.
 * Solo abre el archivo en modo lectura: no modifica, mueve, ejecuta ni recorre directorios.
 * @param {string} filePath Ruta absoluta devuelta por el selector nativo del sistema
 * @returns {{ name: string, extension: string, sizeBytes: number, content: string, truncated: boolean }}
 */
function readAuthorizedDocument(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Ruta de archivo inválida.');
  }

  const resolvedPath = path.resolve(filePath);
  const ext = path.extname(resolvedPath).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error('Solo se permiten documentos con extensión .txt o .md.');
  }

  if (!fs.existsSync(resolvedPath)) {
    throw new Error('El archivo seleccionado no existe.');
  }

  const stats = fs.lstatSync(resolvedPath);
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error('El elemento seleccionado no es un archivo regular válido.');
  }

  const maxBytes = getMaxFileBytes();
  if (stats.size > maxBytes) {
    throw new Error(`El archivo supera el límite permitido de ${Math.round(maxBytes / 1024)} KB.`);
  }

  const buffer = fs.readFileSync(resolvedPath); // solo lectura

  const isUtf16 = buffer.length >= 2 && (
    (buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff)
  );
  if (!isUtf16) {
    const signature = BINARY_SIGNATURES.find((s) => buffer.length >= s.bytes.length &&
      buffer.subarray(0, s.bytes.length).equals(s.bytes));
    if (signature) {
      throw new Error(`El contenido es un archivo ${signature.name}, no texto plano. Solo se permiten .txt y .md reales.`);
    }
    if (buffer.includes(0)) {
      throw new Error('El archivo contiene datos binarios no compatibles con texto plano.');
    }
  }

  const rawText = decodeText(buffer).replace(/\r\n?/g, '\n');
  if (!rawText.trim()) {
    throw new Error('El archivo está vacío.');
  }

  const truncated = rawText.length > MAX_MODEL_CHARS;
  const content = truncated ? rawText.slice(0, MAX_MODEL_CHARS) : rawText;

  return {
    name: path.basename(resolvedPath),
    extension: ext,
    sizeBytes: stats.size,
    content,
    truncated
  };
}

module.exports = {
  ALLOWED_EXTENSIONS,
  MAX_MODEL_CHARS,
  isAllowedFileName,
  readAuthorizedDocument
};
