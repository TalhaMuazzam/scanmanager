// Utility Functions
const fs = require('fs');

function normalizeDateForSql(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;

  const mmdd = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mmdd) {
    const month = mmdd[1].padStart(2, '0');
    const day = mmdd[2].padStart(2, '0');
    const year = mmdd[3];
    return `${year}-${month}-${day}`;
  }

  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const year = iso[1];
    const month = iso[2].padStart(2, '0');
    const day = iso[3].padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  return null;
}

function toDateFolderString(dateValue) {
  const d = new Date(dateValue || new Date());
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function safeNamePart(value, fallback) {
  const s = String(value || '').trim();
  if (!s) return fallback;
  return s
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '') || fallback;
}

function buildCompletedPdfName(documentType, originalName, patientId, dateFolder) {
  const ext = '.pdf';
  const path = require('path');
  const originalBase = path.basename(String(originalName || 'document.pdf'), path.extname(String(originalName || 'document.pdf')));
  const typePart = safeNamePart(documentType || 'UnknownType', 'UnknownType');
  const originalPart = safeNamePart(originalBase, 'Document');
  const patientPart = safeNamePart(`PID${patientId}`, 'PID0');
  return `${typePart}_${originalPart}_${patientPart}_${dateFolder}${ext}`;
}

function toFtpBool(value, defaultValue = false) {
  if (value == null) return defaultValue;
  const s = String(value).trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'y';
}

function extractJsonFromText(text) {
  if (!text) return null;
  const marker = text.match(/JSON_RESULT:(\{[\s\S]*\})/);
  if (marker) {
    try {
      return JSON.parse(marker[1]);
    } catch (err) {
      // fall through to generic regex below
    }
  }

  const matches = text.match(/\{[\s\S]*\}/g);
  if (!matches || matches.length === 0) return null;
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(matches[i]);
    } catch (err) {
      // continue scanning previous block
    }
  }
  return null;
}

function ensureDirExists(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

module.exports = {
  normalizeDateForSql,
  toDateFolderString,
  safeNamePart,
  buildCompletedPdfName,
  toFtpBool,
  extractJsonFromText,
  ensureDirExists
};
