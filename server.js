

const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const sql = require('mssql');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const multer = require('multer');
const ftp = require('basic-ftp');
const Imap = require('imap');
const { simpleParser } = require('mailparser');
const { PassThrough } = require('stream');

// Load environment variables
require('dotenv').config();

const app = express();

const defaultAllowedOrigins = [
  'http://localhost:8000',
  'http://localhost:3000',
  'http://127.0.0.1:8000',
  'http://127.0.0.1:3000'
];

const envAllowedOrigins = String(process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const allowedOrigins = new Set([...defaultAllowedOrigins, ...envAllowedOrigins]);

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.has(origin)) return callback(null, true);
    if (origin.endsWith('.vercel.app')) return callback(null, true);
    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-auth-token']
}));
app.use(bodyParser.json({ limit: '50mb' }));

const uploadDir = path.join(__dirname, 'uploads');
const completedDir = path.join(__dirname, 'completed');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
if (!fs.existsSync(completedDir)) {
  fs.mkdirSync(completedDir, { recursive: true });
}

app.use('/uploads', express.static(uploadDir));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    cb(null, `${timestamp}_${file.originalname}`);
  }
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files allowed'));
    }
  }
});

const dbConfig = {
  user: process.env.SQL_UID || 'sa',
  password: process.env.SQL_PWD || 'Google.com',
  server: process.env.SQL_SERVER || '216.172.39.26',
  port: parseInt(process.env.SQL_PORT || '51433', 10),
  database: process.env.SQL_DATABASE || 'Alembico_DB',
  authentication: {
    type: 'default',
    options: {
      userName: process.env.SQL_UID || 'sa',
      password: process.env.SQL_PWD || 'Google.com'
    }
  },
  options: {
    encrypt: true,
    trustServerCertificate: true,
    enableKeepAlive: true,
    connectTimeout: 15000,
    requestTimeout: 30000
  }
};

const EXTRACTION_SCRIPT = path.join(__dirname, 'check_json_extraction.py');
// const EXTRACTION_SCRIPT = path.join(__dirname, 'extraction_service_new.py'); // Original Python extraction
const VENV_PYTHON = path.join(__dirname, '.venv', 'Scripts', 'python.exe');

// FTP settings for completed PDF upload (replace with your real FTP values)
const FTP_CONFIG = {
  host: '216.172.39.26',
  user: 'talha',
  password: 'Talha77860_1',
  port: 21,
  secure: false,
  baseDir: '/PDFs'
};

//ftp://talha@216.172.39.26/PDFs

// EMAIL CONFIG - Outlook IMAP
// Determine email provider based on email address
function getEmailConfig() {
  const email = process.env.EMAIL_ADDRESS || 'talhamuazzam@gmail.com';
  const password = process.env.EMAIL_PASSWORD || '';
  
  // Gmail configuration
  if (email.includes('@gmail.com')) {
    return {
      email,
      password,
      imapHost: 'imap.gmail.com',
      imapPort: 993,
      imapSecure: true,
      provider: 'gmail'
    };
  }
  
  // Outlook configuration
  if (email.includes('@outlook.com') || email.includes('@live.com') || email.includes('@hotmail.com')) {
    return {
      email,
      password,
      imapHost: 'outlook.office365.com',
      imapPort: 993,
      imapSecure: true,
      provider: 'outlook'
    };
  }
  
  // Default to Gmail
  return {
    email,
    password,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    provider: 'gmail'
  };
}

const EMAIL_CONFIG = getEmailConfig();

const QUEUE_FIELD_MAP = {
  Type: 'Document_Type',
  ReportDate: 'ReportDate',
  ReferringMD: 'ReferringMD',
  SourceHospitalName: 'SourceHospitalName',
  SourceHospitalAddress: 'SourceHospitalAddress',
  PatientFname: 'PatientFname',
  PatientLname: 'PatientLname',
  PatientDOB: 'PatientDOB',
  HealthCardNumber: 'HealthCardNo',
  Gender: 'Gender',
  AccessionNumber: 'AccessionNumber',
  PatientMD: 'PatientMD',
  Priority: 'Priority',
  PatientAddress: 'PatientAddress'
};

let poolPromise = null;
let queueWorkerRunning = false;
let emailWorkerRunning = false;
let emailCheckInterval = null;
let processedEmailUids = new Set(); // Track which emails have been processed to avoid duplicates
let emailCheckIsInitial = true; // Flag to track if this is the first check of the day

async function getPool() {
  if (!poolPromise) {
    poolPromise = sql.connect(dbConfig);
  }
  return poolPromise;
}

function getPythonCommand() {
  return fs.existsSync(VENV_PYTHON) ? VENV_PYTHON : 'python';
}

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

async function uploadCompletedPdfToFtp(localFilePath, dateFolder, fileName) {
  const host = FTP_CONFIG.host;
  const user = FTP_CONFIG.user;
  const password = FTP_CONFIG.password;
  const port = Number.isInteger(FTP_CONFIG.port) ? FTP_CONFIG.port : 21;
  const secure = !!FTP_CONFIG.secure;
  const baseDir = String(FTP_CONFIG.baseDir || '/completed').trim();

  if (!host || !user || !password || host === 'YOUR_FTP_HOST') {
    return { uploaded: false, reason: 'FTP config placeholders not set in server.js' };
  }

  const ftpClient = new ftp.Client(20000);
  ftpClient.ftp.verbose = false;

  const normalizedBase = baseDir.endsWith('/') ? baseDir.slice(0, -1) : baseDir;
  const remoteDir = `${normalizedBase}/${dateFolder}`;
  const remoteFilePath = `${remoteDir}/${fileName}`;

  try {
    await ftpClient.access({ host, user, password, port, secure });
    let dayFolderExists = true;
    try {
      await ftpClient.cd(remoteDir);
    } catch (err) {
      dayFolderExists = false;
    }

    if (!dayFolderExists) {
      await ftpClient.ensureDir(remoteDir);
      console.log(`[TRANSFER] FTP day folder created: ${remoteDir}`);
    } else {
      console.log(`[TRANSFER] FTP day folder exists: ${remoteDir}`);
    }

    await ftpClient.cd(remoteDir);
    await ftpClient.uploadFrom(localFilePath, fileName);
    return { uploaded: true, remotePath: remoteFilePath };
  } catch (err) {
    return { uploaded: false, error: err.message };
  } finally {
    ftpClient.close();
  }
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

function runExtraction(pdfPath) {
  return new Promise((resolve, reject) => {
    const pythonCmd = getPythonCommand();
    const proc = spawn(pythonCmd, [EXTRACTION_SCRIPT, '--extract-only', pdfPath], {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (d) => {
      const chunk = d.toString();
      stdout += chunk;
      process.stdout.write(`[EXTRACT] ${chunk}`);
    });

    proc.stderr.on('data', (d) => {
      const chunk = d.toString();
      stderr += chunk;
      process.stderr.write(`[EXTRACT_ERR] ${chunk}`);
    });

    proc.on('error', (err) => reject(err));

    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr || stdout || `Extraction process exited with code ${code}`));
        return;
      }
      const json = extractJsonFromText(stdout);
      if (!json) {
        reject(new Error('Extraction succeeded but no JSON output was found'));
        return;
      }
      resolve(json);
    });
  });
}

async function insertQueueEntry(filePath, fileName) {
  const pool = await getPool();
  const request = pool.request();

  const result = await request
    .input('documentName', sql.VarChar(255), fileName)
    .input('pdfPath', sql.VarChar(500), filePath)
    .query(`
      INSERT INTO tblDocumentInQueue (
        documentName,
        Pdf_scanned,
        status,
        Document_Type,
        ReportDate,
        ReferringMD,
        SourceHospitalName,
        SourceHospitalAddress,
        PatientFname,
        PatientLname,
        PatientDOB,
        PatientAddress,
        Gender,
        HealthCardNo,
        AccessionNumber,
        PatientMD,
        Priority,
        Finalized_timestamp,
        Duplicate_document_id,
        Form_id,
        updated_manually
      )
      OUTPUT INSERTED.DocumentQueue_id, INSERTED.ArrivalinQueue_timestamp
      VALUES (
        @documentName,
        @pdfPath,
        'Queued',
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        NULL,
        0
      )
    `)

  return result.recordset[0];
}

async function processSingleQueueItem(item) {
  const pool = await getPool();

  await pool.request()
    .input('queueId', sql.Int, item.DocumentQueue_id)
    .query(`
      UPDATE tblDocumentInQueue
      SET status = 'Processing'
      WHERE DocumentQueue_id = @queueId
    `);

  console.log(`[QUEUE] Processing ID ${item.DocumentQueue_id} :: ${item.Pdf_scanned}`);

  try {
    const extracted = await runExtraction(item.Pdf_scanned);
    
    // Handle PatientName splitting if extraction returns it as a single field
    let patientFname = extracted.PatientFname || null;
    let patientLname = extracted.PatientLname || null;
    if (!patientFname && !patientLname && extracted.PatientName) {
      const nameParts = String(extracted.PatientName).trim().split(/\s+/).filter(Boolean);
      if (nameParts.length > 1) {
        patientFname = nameParts.slice(0, -1).join(' ');
        patientLname = nameParts[nameParts.length - 1];
      } else if (nameParts.length === 1) {
        patientLname = nameParts[0];
      }
    }

    const updateReq = pool.request()
      .input('queueId', sql.Int, item.DocumentQueue_id)
      .input('Document_Type', sql.VarChar(100), extracted.Type || null)
      .input('ReportDate', sql.Date, normalizeDateForSql(extracted.ReportDate))
      .input('ReferringMD', sql.VarChar(150), extracted.ReferringMD || null)
      .input('SourceHospitalName', sql.VarChar(200), extracted.SourceHospitalName || null)
      .input('SourceHospitalAddress', sql.VarChar(300), extracted.SourceHospitalAddress || null)
      .input('PatientFname', sql.VarChar(150), patientFname)
      .input('PatientLname', sql.VarChar(150), patientLname)
      .input('PatientDOB', sql.Date, normalizeDateForSql(extracted.PatientDOB))
      .input('PatientAddress', sql.VarChar(300), extracted.PatientAddress || null)
      .input('Gender', sql.VarChar(20), extracted.Gender || null)
      .input('HealthCardNo', sql.VarChar(50), extracted.HealthCardNumber || null)
      .input('AccessionNumber', sql.VarChar(100), extracted.AccessionNumber || null)
      .input('PatientMD', sql.VarChar(150), extracted.PatientMD || null)
      .input('Priority', sql.VarChar(50), extracted.Priority || null);

    await updateReq.query(`
      UPDATE tblDocumentInQueue
      SET
        status = 'Under Review',
        Finalized_timestamp = GETDATE(),
        Document_Type = @Document_Type,
        ReportDate = @ReportDate,
        ReferringMD = @ReferringMD,
        SourceHospitalName = @SourceHospitalName,
        SourceHospitalAddress = @SourceHospitalAddress,
        PatientFname = @PatientFname,
        PatientLname = @PatientLname,
        PatientDOB = @PatientDOB,
        PatientAddress = @PatientAddress,
        Gender = @Gender,
        HealthCardNo = @HealthCardNo,
        AccessionNumber = @AccessionNumber,
        PatientMD = @PatientMD,
        Priority = @Priority
      WHERE DocumentQueue_id = @queueId
    `);

    console.log(`[QUEUE] ID ${item.DocumentQueue_id} moved to Under Review`);
  } catch (err) {
    console.error(`[QUEUE] ID ${item.DocumentQueue_id} failed:`, err.message);
    await pool.request()
      .input('queueId', sql.Int, item.DocumentQueue_id)
      .query(`
        UPDATE tblDocumentInQueue
        SET status = 'Failed', Finalized_timestamp = GETDATE()
        WHERE DocumentQueue_id = @queueId
      `);
  }
}

async function processQueueLoop() {
  if (queueWorkerRunning) return;
  queueWorkerRunning = true;

  try {
    const pool = await getPool();

    while (true) {
      const next = await pool.request().query(`
        SELECT TOP 1 *
        FROM tblDocumentInQueue
        WHERE status = 'Queued'
        ORDER BY ArrivalinQueue_timestamp ASC
      `);

      if (!next.recordset.length) {
        break;
      }

      const item = next.recordset[0];
      await processSingleQueueItem(item);
    }
  } catch (err) {
    console.error('[QUEUE] Worker fatal error:', err);
  } finally {
    queueWorkerRunning = false;
  }
}

function startQueueWorker() {
  processQueueLoop().catch((err) => {
    console.error('[QUEUE] startQueueWorker error:', err);
  });
}

// EMAIL INTEGRATION - Check for PDFs in inbox
async function checkEmailForPDFs(isInitialCheck = false) {
  if (emailWorkerRunning) return;
  emailWorkerRunning = true;

  try {
    const checkType = isInitialCheck ? 'INITIAL' : 'PERIODIC';
    console.log(`[EMAIL] ${checkType} check for new PDFs in ${EMAIL_CONFIG.provider} inbox (${EMAIL_CONFIG.email})...`);
    
    if (!EMAIL_CONFIG.password) {
      console.log('[EMAIL] No password configured, skipping check');
      return;
    }

    const imap = new Imap({
      user: EMAIL_CONFIG.email,
      password: EMAIL_CONFIG.password,
      host: EMAIL_CONFIG.imapHost,
      port: EMAIL_CONFIG.imapPort,
      tls: EMAIL_CONFIG.imapSecure,
      tlsOptions: { rejectUnauthorized: false },
      autotls: 'always',
      connTimeout: 10000,
      authTimeout: 10000
    });

    // Wait for connection to be ready
    await new Promise((resolve, reject) => {
      imap.on('ready', () => {
        resolve();
      });
      imap.on('error', (err) => {
        reject(err);
      });
      imap.connect();
    });

    // Now open the inbox
    // For initial check, use read-write to mark as read; for periodic, use read-only to avoid conflicts
    const openReadOnly = !isInitialCheck; // false for initial (read-write), true for periodic (read-only)
    const box = await new Promise((resolve, reject) => {
      imap.openBox('INBOX', openReadOnly, (err, box) => {
        if (err) reject(err);
        else resolve(box);
      });
    });

    // Box is already open, no need to call status on it (causes error)
    // The openBox call already gives us the latest mailbox state

    // Get today and yesterday's dates for filtering
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    
    // Format today
    const todayDay = String(today.getDate()).padStart(2, '0');
    const todayMonth = months[today.getMonth()];
    const todayYear = today.getFullYear();
    const todayStr = `${todayDay}-${todayMonth}-${todayYear}`;
    
    // Format yesterday
    const yesterdayDay = String(yesterday.getDate()).padStart(2, '0');
    const yesterdayMonth = months[yesterday.getMonth()];
    const yesterdayYear = yesterday.getFullYear();
    const yesterdayStr = `${yesterdayDay}-${yesterdayMonth}-${yesterdayYear}`;
    
    // Determine search criteria - search for emails from yesterday and today
    let searchCriteria;
    if (isInitialCheck) {
      // Initial check: get ALL emails from yesterday and today
      console.log(`[EMAIL] INITIAL CHECK - Getting all emails since: ${yesterdayStr}`);
      searchCriteria = [['SINCE', yesterdayStr]];
    } else {
      // Periodic check: get UNSEEN emails from yesterday and today
      // This catches new emails that haven't been marked as read yet
      console.log(`[EMAIL] PERIODIC CHECK - Getting unseen emails from: ${yesterdayStr}`);
      searchCriteria = [['UNSEEN'], ['SINCE', yesterdayStr]];
    }
    
    const uids = await new Promise((resolve, reject) => {
      imap.search(searchCriteria, (err, results) => {
        if (err) reject(err);
        else resolve(results || []);
      });
    });

    if (uids.length === 0) {
      console.log(`[EMAIL] ${checkType}: No emails found`);
      imap.end();
      return;
    }

    console.log(`[EMAIL] ${checkType}: Found ${uids.length} email(s) to check for PDFs`);
    console.log(`[EMAIL] ${checkType}: UIDs = [${uids.join(', ')}], Tracked = ${processedEmailUids.size}`);

    // Filter out already processed emails
    const newUids = uids.filter(uid => !processedEmailUids.has(uid));
    console.log(`[EMAIL] ${checkType}: ${newUids.length} are new (${uids.length - newUids.length} already processed)`);
    if (newUids.length > 0) {
      console.log(`[EMAIL] ${checkType}: NEW UIDs = [${newUids.join(', ')}]`);
    }

    if (newUids.length === 0) {
      console.log('[EMAIL] All emails already processed, skipping');
      imap.end();
      return;
    }

    // Process all emails in parallel - don't wait for one to complete before starting the next
    console.log(`[EMAIL] Processing ${newUids.length} email(s) in parallel...`);
    await Promise.all(
      newUids.map(uid => 
        downloadEmailAttachments(imap, uid, isInitialCheck)
          .then(() => {
            processedEmailUids.add(uid); // Mark as processed after handling
          })
          .catch(err => {
            console.error(`[EMAIL] Error processing UID ${uid}:`, err.message);
            processedEmailUids.add(uid); // Still mark as processed even on error to avoid retrying
          })
      )
    );

    imap.end();
    console.log(`[EMAIL] ${checkType} check completed`);

  } catch (err) {
    let errorMsg = err.message || 'Unknown error';
    
    // Provide helpful messages for common Gmail/email issues
    if (EMAIL_CONFIG.provider === 'gmail') {
      if (errorMsg.includes('authenticate') || errorMsg.includes('login') || errorMsg.includes('Authentication')) {
        console.error('[EMAIL] Gmail authentication failed!');
        console.error('[EMAIL] Make sure:');
        console.error('[EMAIL]   1. IMAP is enabled in Gmail settings: https://myaccount.google.com/lesssecureapps');
        console.error('[EMAIL]   2. Use App Password if 2FA is enabled: https://myaccount.google.com/apppasswords');
        console.error('[EMAIL]   3. Check .env file has correct EMAIL_PASSWORD');
        console.error('[EMAIL] Error details:', errorMsg);
      } else {
        console.error('[EMAIL] Gmail error:', errorMsg);
      }
    } else if (EMAIL_CONFIG.provider === 'outlook') {
      if (errorMsg.includes('authenticate') || errorMsg.includes('login') || errorMsg.includes('Authentication')) {
        console.error('[EMAIL] Outlook authentication failed!');
        console.error('[EMAIL] Make sure:');
        console.error('[EMAIL]   1. Use App Password created at: https://account.microsoft.com/security');
        console.error('[EMAIL]   2. Check .env file has correct EMAIL_PASSWORD');
        console.error('[EMAIL] Error details:', errorMsg);
      } else {
        console.error('[EMAIL] Outlook error:', errorMsg);
      }
    } else {
      console.error('[EMAIL] Error checking email:', errorMsg);
    }
  } finally {
    emailWorkerRunning = false;
  }
}

async function downloadEmailAttachments(imap, uid, shouldMarkAsRead = true) {
  return new Promise((resolve) => {
    // Fetch structure to find attachments
    const f = imap.fetch(uid, { bodies: 'HEADER.FIELDS (FROM SUBJECT)', struct: true });

    let emailInfo = { from: 'Unknown', subject: 'Unknown' };
    let attachments = [];

    f.on('message', (msg) => {
      let headerData = '';

      msg.on('body', (stream, info) => {
        let data = '';
        stream.on('data', (chunk) => {
          data += chunk.toString();
        });
        stream.on('end', () => {
          const fromMatch = data.match(/From:\s*(.+)/i);
          const subMatch = data.match(/Subject:\s*(.+)/i);
          if (fromMatch) emailInfo.from = fromMatch[1].trim();
          if (subMatch) emailInfo.subject = subMatch[1].trim();
        });
      });

      msg.on('attributes', (attrs) => {
        // Parse structure to find PDF attachments
        if (attrs.struct) {
          findPdfAttachments(attrs.struct, attachments);
        }
      });

      msg.on('end', async () => {
        // Mark as read only if in initial check or when shouldMarkAsRead is true
        if (shouldMarkAsRead) {
          imap.addFlags(uid, ['\\Seen'], (err) => {
            if (err && err.message && err.message.includes('READ-ONLY')) {
              // Expected for periodic checks - silent fail
            } else if (err) {
              console.error('[EMAIL] Error marking as read:', err.message);
            }
          });
        }

        if (attachments.length > 0) {
          console.log(`[EMAIL] ✓ Found PDFs in email from: ${emailInfo.from}`);
          // Download each PDF attachment
          for (const attachment of attachments) {
            try {
              await downloadAttachment(imap, uid, attachment);
            } catch (err) {
              console.error('[EMAIL] Error downloading attachment:', err.message);
            }
          }
        }
        
        resolve();
      });
    });

    f.on('error', (err) => {
      console.error('[EMAIL] Fetch error:', err.message);
      resolve();
    });
  });
}

// Helper to find PDF attachments in email structure
function findPdfAttachments(structure, attachments, partPath = '1') {
  if (!structure) return;

  if (Array.isArray(structure)) {
    structure.forEach((part, index) => {
      const newPath = partPath ? `${partPath}.${index + 1}` : `${index + 1}`;
      findPdfAttachments(part, attachments, newPath);
    });
  } else if (structure) {
    const type = structure.type || 'unknown';
    const subtype = structure.subtype || 'unknown';
    
    // Get filename from multiple possible locations
    let filename = null;
    if (structure.params?.name) {
      filename = structure.params.name;
    } else if (structure.disposition?.params?.filename) {
      filename = structure.disposition.params.filename;
    } else if (structure.params?.filename) {
      filename = structure.params.filename;
    }

    // Check if this is a PDF (by type or extension)
    if ((type === 'application' && subtype === 'pdf') || 
        (filename && filename.toLowerCase().endsWith('.pdf'))) {
      if (!filename) {
        filename = `document_${partPath.replace(/\./g, '_')}.pdf`;
      }
      console.log(`[EMAIL] Found PDF attachment: ${filename} (Part: ${partPath})`);
      attachments.push({ filename, partPath });
    }
  }
}

// Download individual attachment using literal fetch
async function downloadAttachment(imap, uid, attachment) {
  return new Promise((resolve, reject) => {
    console.log(`[EMAIL] Fetching email ${uid} to extract PDF: ${attachment.filename}`);
    
    // Fetch entire email and extract base64 PDF
    const f = imap.fetch(uid, { bodies: '' });
    let emailContent = '';

    f.on('message', (msg) => {
      msg.on('body', (stream) => {
        stream.on('data', (chunk) => {
          emailContent += chunk.toString('utf-8');
        });

        stream.on('error', reject);

        stream.on('end', async () => {
          try {
            if (emailContent.length === 0) {
              throw new Error('Empty email content');
            }

            console.log(`[EMAIL] Email content fetched: ${emailContent.length} bytes`);

            // Parse email to find base64-encoded PDF
            const lines = emailContent.split('\n');
            let pdfStartLine = -1;
            const filename = attachment.filename;
            
            // Find the attachment section with this filename
            for (let i = 0; i < lines.length; i++) {
              if (lines[i].includes('filename') && lines[i].includes(filename)) {
                console.log(`[EMAIL] Found filename at line ${i}`);
                // Look for base64 encoding marker
                for (let j = i; j < Math.min(i + 10, lines.length); j++) {
                  if (lines[j].toLowerCase().includes('base64')) {
                    pdfStartLine = j + 2; // Skip encoding line and blank line
                    break;
                  }
                }
                if (pdfStartLine >= 0) break;
              }
            }
            
            if (pdfStartLine < 0) {
              throw new Error(`Could not find PDF section in email for ${filename}`);
            }
            
            console.log(`[EMAIL] Extracting base64 from line ${pdfStartLine}`);
            
            // Extract base64 data
            let base64Data = '';  
            for (let i = pdfStartLine; i < lines.length; i++) {
              const line = lines[i].trim();
              // Stop at boundary or non-base64 content
              if (line.startsWith('--') || (line.length > 0 && !line.match(/^[A-Za-z0-9+/=]*$/))) {
                break;
              }
              if (line.length > 0) {
                base64Data += line;
              }
            }
            
            if (!base64Data || base64Data.length < 100) {
              throw new Error('Could not extract valid base64 data');
            }

            console.log(`[EMAIL] Base64 data extracted: ${base64Data.length} characters`);
            
            // Decode base64 to binary
            const buffer = Buffer.from(base64Data, 'base64');
            console.log(`[EMAIL] Decoded to ${buffer.length} bytes`);
            
            // Save to disk
            const filePath = path.join(uploadDir, `${Date.now()}_${filename}`);
            await fs.promises.writeFile(filePath, buffer);
            console.log(`[EMAIL] ✓ Downloaded PDF: ${filename} (${buffer.length} bytes)`);

            // Add to queue (queue worker will handle extraction)
            const queueResult = await insertQueueEntry(filePath, filename);
            const queueId = queueResult?.DocumentQueue_id;
            console.log(`[EMAIL] ✓ Added to queue: Queue ID ${queueId}`);

            resolve();
          } catch (err) {
            console.error(`[EMAIL] Error: ${err.message}`);
            reject(err);
          }
        });
      });
    });

    f.on('error', reject);
  });
}

function startEmailWorker() {
  // Initial check - get ALL emails from today
  console.log('[EMAIL] Starting email worker - performing initial check...');
  checkEmailForPDFs(true).then(() => {
    console.log('[EMAIL] Initial check complete - switching to 20-second periodic checks');
    emailCheckIsInitial = false;
  }).catch(err => {
    console.error('[EMAIL] Initial check error:', err);
  });

  // Check every 20 seconds after initial check (for new emails only)
  if (!emailCheckInterval) {
    emailCheckInterval = setInterval(() => {
      checkEmailForPDFs(false).catch(err => {
        console.error('[EMAIL] Periodic check error:', err);
      });
    }, 20 * 1000); // 20 seconds
  }
}

// Simple JWT token generation (basic implementation)
function generateToken(staffId, userName) {
  const payload = {
    staffId,
    userName,
    timestamp: Date.now()
  };
  // In production, use a proper JWT library
  return Buffer.from(JSON.stringify(payload)).toString('base64');
}

function verifyToken(token) {
  try {
    const payload = JSON.parse(Buffer.from(token, 'base64').toString('utf8'));
    return payload;
  } catch (err) {
    return null;
  }
}

// POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { userName, staffPassword } = req.body || {};

    if (!userName || !staffPassword) {
      return res.status(400).json({ message: 'Username and password required' });
    }

    const pool = await getPool();
    const query = `
      SELECT Staff_id, userName, staffPassword
      FROM tblStaff1
      WHERE userName = @userName
    `;

    const result = await pool.request()
      .input('userName', sql.VarChar, userName)
      .query(query);

    if (!result.recordset || result.recordset.length === 0) {
      return res.status(401).json({ message: 'Invalid username or password' });
    }

    const staff = result.recordset[0];

    // Compare password (in production, use bcrypt)
    if (staff.staffPassword !== staffPassword) {
      return res.status(401).json({ message: 'Invalid username or password' });
    }

    // Generate auth token
    const token = generateToken(staff.Staff_id, staff.userName);

    res.json({
      success: true,
      token,
      staffId: staff.Staff_id,
      userName: staff.userName,
      staffName: staff.userName
    });

  } catch (err) {
    console.error('[AUTH] Login error:', err);
    res.status(500).json({ message: 'Server error during login' });
  }
});

// Middleware to verify auth token
function verifyAuthToken(req, res, next) {
  const token = req.headers['x-auth-token'] || req.query.token;

  if (!token) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ message: 'Invalid authentication token' });
  }

  req.staffId = payload.staffId;
  req.userName = payload.userName;
  next();
}

// POST /api/auth/logout
app.post('/api/auth/logout', (req, res) => {
  // Since we're using token-based auth, logout is client-side
  res.json({ success: true, message: 'Logged out successfully' });
});

// POST /api/email/check-for-pdfs
app.post('/api/email/check-for-pdfs', async (req, res) => {
  try {
    // Check if email password is configured
    if (!EMAIL_CONFIG.password) {
      return res.status(400).json({ 
        message: 'Email password not configured. Set EMAIL_PASSWORD environment variable.' 
      });
    }

    res.json({ 
      success: true, 
      message: 'Email check started. PDFs will be added to queue.' 
    });

    // Run check in background (don't wait)
    checkEmailForPDFs().catch(err => {
      console.error('[EMAIL] Manual check error:', err);
    });

  } catch (err) {
    console.error('[EMAIL] Request error:', err);
    res.status(500).json({ message: 'Failed to check email' });
  }
});

// GET /api/email/status
app.get('/api/email/status', (req, res) => {
  res.json({
    status: emailWorkerRunning ? 'checking' : 'idle',
    email: EMAIL_CONFIG.email,
    lastCheck: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.json({ ok: true, uptime: process.uptime() });
});

// POST /api/patient/match
app.post('/api/patient/match', async (req, res) => {
  let { dob, lastName, healthCardNo } = req.body || {};
  const rawHc = String(healthCardNo || '').trim();
  const trimmedLastName = String(lastName || '').trim();
  console.log('[MATCH] Request:', { dob, lastName: trimmedLastName, healthCardNo: rawHc });
  if (!rawHc && (!dob || !trimmedLastName)) {
    console.log('[MATCH] Rejected: missing required match inputs');
    return res.status(400).json({ error: 'healthCardNo or (dob and lastName) required' });
  }

  try {
    const pool = await getPool();
    let dobFormatted = String(dob || '').trim();
    if (dobFormatted.match(/^\d{1,2}\/\d{1,2}\/\d{4}$/)) {
      const parts = dobFormatted.split('/');
      dobFormatted = `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
    } else {
      const isoParts = dobFormatted.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (isoParts) {
        dobFormatted = `${isoParts[1]}-${isoParts[2].padStart(2, '0')}-${isoParts[3].padStart(2, '0')}`;
      } else {
        const parsed = new Date(dobFormatted);
        if (!Number.isNaN(parsed.getTime())) {
          dobFormatted = parsed.toISOString().split('T')[0];
        }
      }
    }

    const hcCompact = rawHc.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const hcCore = hcCompact.replace(/[A-Z]{1,3}$/, '');
    const hcDigits = (hcCore.match(/\d/g) || []).join('');
    const hcAlnum = hcCore;

    if (hcDigits || hcAlnum) {
      console.log('[MATCH] Trying health-card-first', { hcDigits, hcAlnum });
      const hcRequest = pool.request();
      hcRequest.input('hcDigits', sql.VarChar, hcDigits);
      hcRequest.input('hcAlnum', sql.VarChar, hcAlnum);

      const hcResult = await hcRequest.query(`
        SELECT patientId, ISNULL(fname, '') as fname, ISNULL(lname, '') as lname, birthday, sex, ISNULL(hcardNo, '') as hcardNo
        FROM tblPatient1
        WHERE
          (
            @hcDigits <> ''
            AND REPLACE(REPLACE(REPLACE(ISNULL(hcardNo, ''), ' ', ''), '-', ''), '/', '') LIKE CONCAT(@hcDigits, '%')
          )
          OR (
            @hcAlnum <> ''
            AND UPPER(REPLACE(REPLACE(REPLACE(ISNULL(hcardNo, ''), ' ', ''), '-', ''), '/', '')) LIKE CONCAT(@hcAlnum, '%')
          )
        ORDER BY patientId DESC
      `);

      const hcMatches = hcResult.recordset || [];
      console.log(`[MATCH] Health card matches: ${hcMatches.length}`);
      if (hcMatches.length > 0) {
        return res.json(hcMatches);
      }
    }

    if (dobFormatted && trimmedLastName) {
      console.log('[MATCH] Falling back to DOB + lastName', { dobFormatted, lastName: trimmedLastName });
      const backupRequest = pool.request();
      backupRequest.input('dob', sql.VarChar, dobFormatted);
      backupRequest.input('lastName', sql.VarChar, trimmedLastName);

      const backupResult = await backupRequest.query(`
        SELECT patientId, ISNULL(fname, '') as fname, ISNULL(lname, '') as lname, birthday, sex, ISNULL(hcardNo, '') as hcardNo
        FROM tblPatient1
        WHERE
          CONVERT(VARCHAR(10), birthday, 23) = @dob
          AND UPPER(ISNULL(lname, '')) = UPPER(@lastName)
        ORDER BY patientId DESC
      `);

      console.log(`[MATCH] Fallback matches: ${(backupResult.recordset || []).length}`);
      return res.json(backupResult.recordset || []);
    }

    console.log('[MATCH] No usable fallback criteria after health-card miss');
    return res.json([]);
  } catch (err) {
    console.error('[MATCH] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/patient/create
app.post('/api/patient/create', async (req, res) => {
  const payload = req.body || {};

  try {
    const pool = await getPool();
    const request = pool.request();

    const dbMap = {
      fname: 'fname',
      lname: 'lname',
      birthday: 'birthday',
      sex: 'sex',
      hcardNo: 'hcardNo',
      type: 'type',
      updateDate: 'updateDate',
      address: 'address'
    };

    const validCols = ['patientId', 'fname', 'lname', 'birthday', 'sex', 'hcardNo', 'type', 'updateDate', 'address'];
    const keys = [];
    const values = [];

    for (const [key, val] of Object.entries(payload)) {
      const dbCol = dbMap[key] || key;
      if (validCols.includes(dbCol) && dbCol.toLowerCase() !== 'patientid') {
        keys.push(`[${dbCol}]`);
        values.push(`@${dbCol}`);
        request.input(dbCol, val);
      }
    }

    if (!keys.length) {
      return res.status(400).json({ error: 'No valid fields to insert' });
    }

    const result = await request.query(`
      INSERT INTO tblPatient1 (${keys.join(',')})
      OUTPUT INSERTED.patientId
      VALUES (${values.join(',')})
    `);

    const patientId = result.recordset?.[0]?.patientId || null;
    res.json({ success: true, patientId });
  } catch (err) {
    console.error('[CREATE] Error:', err.message);
    res.status(500).json({ error: String(err.message) });
  }
});

// GET /api/patient/:id
app.get('/api/patient/:id', async (req, res) => {
  const { id } = req.params;
  if (!id) return res.status(400).json({ error: 'Patient ID required' });

  try {
    const pool = await getPool();
    const result = await pool.request()
      .input('id', sql.Int, parseInt(id, 10))
      .query('SELECT * FROM tblPatient1 WHERE patientId = @id');

    if (result.recordset?.length) {
      res.json(result.recordset[0]);
    } else {
      res.status(404).json({ error: 'Patient not found' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/upload - single upload + immediate queue insert
app.post('/api/upload', upload.single('pdf'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No PDF file uploaded' });
    }

    const filePath = req.file.path;
    const inserted = await insertQueueEntry(filePath, req.file.filename);
    startQueueWorker();

    res.json({
      success: true,
      filePath,
      fileName: req.file.filename,
      queue_id: inserted.DocumentQueue_id,
      arrival: inserted.ArrivalinQueue_timestamp,
      status: 'Queued'
    });
  } catch (err) {
    console.error('[API] Upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/documents/upload-batch - upload folder and queue all PDFs
app.post('/api/documents/upload-batch', upload.array('pdfs', 500), async (req, res) => {
  try {
    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({ error: 'No PDF files uploaded' });
    }

    const insertedRows = [];
    for (const file of files) {
      const row = await insertQueueEntry(file.path, file.filename);
      insertedRows.push({
        queue_id: row.DocumentQueue_id,
        arrival: row.ArrivalinQueue_timestamp,
        fileName: file.filename,
        originalName: file.originalname,
        pdfPath: file.path,
        status: 'Queued'
      });
    }

    console.log(`[QUEUE] Inserted ${insertedRows.length} document(s) in Queued state`);
    startQueueWorker();

    res.json({ success: true, count: insertedRows.length, items: insertedRows });
  } catch (err) {
    console.error('[BATCH UPLOAD] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/documents/process - manual trigger for queue worker
app.post('/api/documents/process', async (req, res) => {
  startQueueWorker();
  res.json({ success: true, message: 'Queue worker started' });
});

// GET /api/documents/status
app.get('/api/documents/status', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        [Queued] = COUNT(CASE WHEN status IN ('Queued', 'In Queue') THEN 1 END),
        [Processing] = COUNT(CASE WHEN status = 'Processing' THEN 1 END),
        [UnderReview] = COUNT(CASE WHEN status = 'Under Review' THEN 1 END),
        [Completed] = COUNT(CASE WHEN status = 'Completed' THEN 1 END),
        [Failed] = COUNT(CASE WHEN status = 'Failed' THEN 1 END),
        [Total] = COUNT(*)
      FROM tblDocumentInQueue
    `);

    const row = result.recordset[0] || {};
    res.json({
      queued: row.Queued || 0,
      processing: row.Processing || 0,
      under_review: row.UnderReview || 0,
      completed: row.Completed || 0,
      failed: row.Failed || 0,
      total: row.Total || 0,
      worker_running: queueWorkerRunning
    });
  } catch (err) {
    console.error('[DOCUMENTS] Status error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/queue/all
app.get('/api/documents/queue/all', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT *
      FROM tblDocumentInQueue
      ORDER BY ArrivalinQueue_timestamp DESC
    `);

    res.json(result.recordset || []);
  } catch (err) {
    console.error('[QUEUE] Get all error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/queue/ready
app.get('/api/documents/queue/ready', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT *
      FROM tblDocumentInQueue
      WHERE status = 'Under Review'
      ORDER BY ArrivalinQueue_timestamp DESC
    `);

    res.json(result.recordset || []);
  } catch (err) {
    console.error('[QUEUE] Ready error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/queue/:queue_id
app.get('/api/documents/queue/:queue_id', async (req, res) => {
  try {
    const { queue_id } = req.params;
    const pool = await getPool();

    const result = await pool.request()
      .input('queue_id', sql.Int, parseInt(queue_id, 10))
      .query('SELECT * FROM tblDocumentInQueue WHERE DocumentQueue_id = @queue_id');

    if (!result.recordset.length) {
      return res.status(404).json({ error: 'Queue entry not found' });
    }

    res.json(result.recordset[0]);
  } catch (err) {
    console.error('[QUEUE] Get by id error:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/documents/queue/:queue_id - remove queue record before final completion
app.delete('/api/documents/queue/:queue_id', async (req, res) => {
  try {
    const { queue_id } = req.params;
    const pool = await getPool();
    const parsedId = parseInt(queue_id, 10);

    if (!Number.isInteger(parsedId)) {
      return res.status(400).json({ error: 'Invalid queue_id' });
    }

    const existing = await pool.request()
      .input('queue_id', sql.Int, parsedId)
      .query('SELECT DocumentQueue_id, status, Pdf_scanned FROM tblDocumentInQueue WHERE DocumentQueue_id = @queue_id');

    const row = existing.recordset?.[0];
    if (!row) {
      return res.json({ success: true, message: 'Queue item already removed' });
    }

    if (row.status === 'Completed') {
      return res.status(400).json({ error: 'Completed items cannot be removed from queue' });
    }

    const delResult = await pool.request()
      .input('queue_id', sql.Int, parsedId)
      .query('DELETE FROM tblDocumentInQueue WHERE DocumentQueue_id = @queue_id');

    if ((delResult.rowsAffected?.[0] || 0) === 0) {
      return res.status(409).json({ error: 'Queue item could not be deleted (possibly locked by processing)' });
    }

    if (row.Pdf_scanned && fs.existsSync(row.Pdf_scanned)) {
      try {
        fs.unlinkSync(row.Pdf_scanned);
      } catch (err) {
        console.warn('[QUEUE] Could not delete PDF file:', row.Pdf_scanned);
      }
    }

    res.json({ success: true, message: 'Queue item removed' });
  } catch (err) {
    console.error('[QUEUE] Delete error:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/documents/queue - remove all non-completed queue rows
app.delete('/api/documents/queue', async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      DELETE FROM tblDocumentInQueue
      WHERE status <> 'Completed'
    `);

    res.json({ success: true, removed: result.rowsAffected?.[0] || 0 });
  } catch (err) {
    console.error('[QUEUE] Clear error:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/documents/queue/:queue_id - update extracted fields while reviewing
app.patch('/api/documents/queue/:queue_id', async (req, res) => {
  try {
    const { queue_id } = req.params;
    const payload = req.body || {};

    const setClauses = [];
    const request = (await getPool()).request()
      .input('queue_id', sql.Int, parseInt(queue_id, 10));

    let bindIdx = 0;
    for (const [key, value] of Object.entries(payload)) {
      const dbCol = QUEUE_FIELD_MAP[key] || key;
      if (!Object.values(QUEUE_FIELD_MAP).includes(dbCol)) continue;

      bindIdx += 1;
      const p = `p${bindIdx}`;
      if (dbCol === 'ReportDate' || dbCol === 'PatientDOB') {
        request.input(p, sql.Date, normalizeDateForSql(value));
      } else {
        request.input(p, sql.VarChar(sql.MAX), value == null ? null : String(value));
      }
      setClauses.push(`${dbCol} = @${p}`);
    }

    if (!setClauses.length) {
      return res.status(400).json({ error: 'No valid queue fields provided' });
    }

    await request.query(`
      UPDATE tblDocumentInQueue
      SET ${setClauses.join(', ')}, updated_manually = 1
      WHERE DocumentQueue_id = @queue_id
    `);

    res.json({ success: true });
  } catch (err) {
    console.error('[QUEUE] Patch error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/:id
app.get('/api/documents/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await getPool();
    const result = await pool.request()
      .input('id', sql.Int, parseInt(id, 10))
      .query('SELECT * FROM tblDocuments WHERE Document_id = @id');

    if (!result.recordset?.length) {
      return res.status(404).json({ error: 'Document not found' });
    }

    res.json(result.recordset[0]);
  } catch (err) {
    console.error('[DOCUMENTS] Get error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/patient/:patient_id
app.get('/api/documents/patient/:patient_id', async (req, res) => {
  const { patient_id } = req.params;

  try {
    const pool = await getPool();
    const result = await pool.request()
      .input('patient_id', sql.Int, parseInt(patient_id, 10))
      .query(`
        SELECT *
        FROM tblDocuments
        WHERE PatientId = @patient_id
        ORDER BY Arrival_timestamp DESC
      `);

    res.json(result.recordset || []);
  } catch (err) {
    console.error('[DOCUMENTS] Get patient docs error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/documents/attach-only - Just attach to patient profile without changing queue status
app.post('/api/documents/attach-only', async (req, res) => {
  try {
    const { queue_id, patient_id, is_edited } = req.body || {};

    if (!queue_id || !patient_id) {
      return res.status(400).json({ error: 'queue_id and patient_id required' });
    }

    const pool = await getPool();

    const queueResult = await pool.request()
      .input('queue_id', sql.Int, parseInt(queue_id, 10))
      .query('SELECT * FROM tblDocumentInQueue WHERE DocumentQueue_id = @queue_id');

    const queueRow = queueResult.recordset?.[0];
    if (!queueRow) {
      return res.status(404).json({ error: 'Queue entry not found' });
    }

    if (queueRow.status !== 'Under Review') {
      return res.status(400).json({ error: `Cannot attach for status '${queueRow.status}', must be Under Review` });
    }

    const finalizedAt = new Date();

    const insertReq = pool.request()
      .input('PatientId', sql.Int, parseInt(patient_id, 10))
      .input('DocumentQueue_id', sql.Int, parseInt(queue_id, 10))
      .input('documentName', sql.VarChar(255), queueRow.documentName)
      .input('Document_Type', sql.VarChar(100), queueRow.Document_Type)
      .input('ReportDate', sql.Date, queueRow.ReportDate)
      .input('ReferringMD', sql.VarChar(150), queueRow.ReferringMD)
      .input('SourceHospitalName', sql.VarChar(200), queueRow.SourceHospitalName)
      .input('SourceHospitalAddress', sql.VarChar(300), queueRow.SourceHospitalAddress)
      .input('PatientFname', sql.VarChar(150), queueRow.PatientFname)
      .input('PatientLname', sql.VarChar(150), queueRow.PatientLname)
      .input('PatientDOB', sql.Date, queueRow.PatientDOB)
      .input('PatientAddress', sql.VarChar(300), queueRow.PatientAddress)
      .input('Gender', sql.VarChar(20), queueRow.Gender)
      .input('HealthCardNo', sql.VarChar(50), queueRow.HealthCardNo)
      .input('AccessionNumber', sql.VarChar(100), queueRow.AccessionNumber)
      .input('PatientMD', sql.VarChar(150), queueRow.PatientMD)
      .input('Priority', sql.VarChar(50), queueRow.Priority)
      .input('Pdf_scanned', sql.VarChar(500), queueRow.Pdf_scanned)
      .input('Finalized_timestamp', sql.DateTime2, finalizedAt)
      .input('Is_edited', sql.Bit, is_edited ? 1 : 0)
      .input('updated_manually', sql.Bit, queueRow.updated_manually ? 1 : 0);

    const insertResult = await insertReq.query(`
      INSERT INTO tblDocuments (
        PatientId,
        DocumentQueue_id,
        documentName,
        Document_Type,
        ReportDate,
        ReferringMD,
        SourceHospitalName,
        SourceHospitalAddress,
        PatientFname,
        PatientLname,
        PatientDOB,
        PatientAddress,
        Gender,
        HealthCardNo,
        AccessionNumber,
        PatientMD,
        Priority,
        Pdf_scanned,
        Finalized_timestamp,
        Is_edited,
        updated_manually,
        status
      )
      OUTPUT INSERTED.Document_id
      VALUES (
        @PatientId,
        @DocumentQueue_id,
        @documentName,
        @Document_Type,
        @ReportDate,
        @ReferringMD,
        @SourceHospitalName,
        @SourceHospitalAddress,
        @PatientFname,
        @PatientLname,
        @PatientDOB,
        @PatientAddress,
        @Gender,
        @HealthCardNo,
        @AccessionNumber,
        @PatientMD,
        @Priority,
        @Pdf_scanned,
        @Finalized_timestamp,
        @Is_edited,
        @updated_manually,
        'Completed'
      )
    `);

    const documentId = insertResult.recordset?.[0]?.Document_id;

    res.json({
      success: true,
      document_id: documentId,
      message: 'Document attached to patient profile'
    });
  } catch (err) {
    console.error('[ATTACH-ONLY] Error:', err);
    res.status(500).json({ error: err.message || 'Attach failed' });
  }
});

// POST /api/documents/transfer
app.post('/api/documents/transfer', async (req, res) => {
  try {
    const { queue_id, patient_id, is_edited, action } = req.body || {};

    if (!queue_id || !patient_id) {
      return res.status(400).json({ error: 'queue_id and patient_id required' });
    }

    const pool = await getPool();

    const queueResult = await pool.request()
      .input('queue_id', sql.Int, parseInt(queue_id, 10))
      .query('SELECT * FROM tblDocumentInQueue WHERE DocumentQueue_id = @queue_id');

    const queueRow = queueResult.recordset?.[0];
    if (!queueRow) {
      return res.status(404).json({ error: 'Queue entry not found' });
    }

    if (queueRow.status !== 'Under Review') {
      return res.status(400).json({ error: `Cannot transfer status '${queueRow.status}', must be Under Review` });
    }

    const actionMap = {
      accept: 1,
      reject: 2,
      pretest: 3,
      notify: 4,
      schedule: 5,
      attach: 6
    };
    const actionTakenId = action ? (actionMap[action] || null) : null;
    const finalizedAt = new Date();

    // Check if document was already attached
    const existingDocResult = await pool.request()
      .input('DocumentQueue_id', sql.Int, parseInt(queue_id, 10))
      .query('SELECT Document_id FROM tblDocuments WHERE DocumentQueue_id = @DocumentQueue_id');
    
    let documentId;
    
    if (existingDocResult.recordset?.length > 0) {
      // Document already exists (was attached), just update it with action
      documentId = existingDocResult.recordset[0].Document_id;
      await pool.request()
        .input('Document_id', sql.Int, documentId)
        .input('actionTakenId', sql.Int, actionTakenId)
        .input('Finalized_timestamp', sql.DateTime2, finalizedAt)
        .query(`
          UPDATE tblDocuments
          SET actionTakenId = @actionTakenId,
              Finalized_timestamp = @Finalized_timestamp
          WHERE Document_id = @Document_id
        `);
      console.log(`[TRANSFER] Updated existing document ${documentId} with action`);
    } else {
      // Create new document entry
      const insertReq = pool.request()
        .input('PatientId', sql.Int, parseInt(patient_id, 10))
        .input('DocumentQueue_id', sql.Int, parseInt(queue_id, 10))
        .input('documentName', sql.VarChar(255), queueRow.documentName)
        .input('Document_Type', sql.VarChar(100), queueRow.Document_Type)
        .input('ReportDate', sql.Date, queueRow.ReportDate)
        .input('ReferringMD', sql.VarChar(150), queueRow.ReferringMD)
        .input('SourceHospitalName', sql.VarChar(200), queueRow.SourceHospitalName)
        .input('SourceHospitalAddress', sql.VarChar(300), queueRow.SourceHospitalAddress)
        .input('PatientFname', sql.VarChar(150), queueRow.PatientFname)
        .input('PatientLname', sql.VarChar(150), queueRow.PatientLname)
        .input('PatientDOB', sql.Date, queueRow.PatientDOB)
        .input('PatientAddress', sql.VarChar(300), queueRow.PatientAddress)
        .input('Gender', sql.VarChar(20), queueRow.Gender)
        .input('HealthCardNo', sql.VarChar(50), queueRow.HealthCardNo)
        .input('AccessionNumber', sql.VarChar(100), queueRow.AccessionNumber)
        .input('PatientMD', sql.VarChar(150), queueRow.PatientMD)
        .input('Priority', sql.VarChar(50), queueRow.Priority)
        .input('Pdf_scanned', sql.VarChar(500), queueRow.Pdf_scanned)
        .input('Finalized_timestamp', sql.DateTime2, finalizedAt)
        .input('Is_edited', sql.Bit, is_edited ? 1 : 0)
        .input('updated_manually', sql.Bit, queueRow.updated_manually ? 1 : 0)
        .input('actionTakenId', sql.Int, actionTakenId);

      const insertResult = await insertReq.query(`
        INSERT INTO tblDocuments (
          PatientId,
          DocumentQueue_id,
          documentName,
          Document_Type,
          ReportDate,
          ReferringMD,
          SourceHospitalName,
          SourceHospitalAddress,
          PatientFname,
          PatientLname,
          PatientDOB,
          PatientAddress,
          Gender,
          HealthCardNo,
          AccessionNumber,
          PatientMD,
          Priority,
          Pdf_scanned,
          Finalized_timestamp,
          Is_edited,
          updated_manually,
          actionTakenId,
          status
        )
        OUTPUT INSERTED.Document_id
        VALUES (
          @PatientId,
          @DocumentQueue_id,
          @documentName,
          @Document_Type,
          @ReportDate,
          @ReferringMD,
          @SourceHospitalName,
          @SourceHospitalAddress,
          @PatientFname,
          @PatientLname,
          @PatientDOB,
          @PatientAddress,
          @Gender,
          @HealthCardNo,
          @AccessionNumber,
          @PatientMD,
          @Priority,
          @Pdf_scanned,
          @Finalized_timestamp,
          @Is_edited,
          @updated_manually,
          @actionTakenId,
          'Completed'
        )
      `);

      documentId = insertResult.recordset?.[0]?.Document_id;
    }

    const dateFolder = toDateFolderString(finalizedAt);
    const completedFileName = buildCompletedPdfName(
      queueRow.Document_Type,
      queueRow.documentName || queueRow.Pdf_scanned || 'document.pdf',
      patient_id,
      dateFolder
    );

    let localCompletedPath = null;
    let ftpUpload = { uploaded: false, reason: 'Source PDF not found' };

    if (queueRow.Pdf_scanned && fs.existsSync(queueRow.Pdf_scanned)) {
      const dayFolderPath = path.join(completedDir, dateFolder);
      fs.mkdirSync(dayFolderPath, { recursive: true });
      localCompletedPath = path.join(dayFolderPath, completedFileName);
      fs.copyFileSync(queueRow.Pdf_scanned, localCompletedPath);
      console.log(`[TRANSFER] Local completed copy saved: ${localCompletedPath}`);

      ftpUpload = await uploadCompletedPdfToFtp(localCompletedPath, dateFolder, completedFileName);
      if (ftpUpload.uploaded) {
        console.log(`[TRANSFER] FTP upload success: ${ftpUpload.remotePath}`);
      } else {
        console.warn(`[TRANSFER] FTP upload skipped/failed: ${ftpUpload.reason || ftpUpload.error}`);
      }
    }

    await pool.request()
      .input('queue_id', sql.Int, parseInt(queue_id, 10))
      .query(`
        UPDATE tblDocumentInQueue
        SET status = 'Completed', Finalized_timestamp = GETDATE()
        WHERE DocumentQueue_id = @queue_id
      `);

    res.json({
      success: true,
      document_id: documentId,
      local_completed_pdf: localCompletedPath,
      ftp_uploaded: !!ftpUpload.uploaded,
      ftp_path: ftpUpload.remotePath || null,
      ftp_note: ftpUpload.reason || ftpUpload.error || null,
      message: 'Document created from queue entry'
    });
  } catch (err) {
    console.error('[TRANSFER] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

const port = process.env.PORT || 3001;
app.listen(port, () => {
  console.log(`Server listening on ${port}`);
  console.log('[QUEUE] Worker auto-poll enabled every 10 seconds');
  setInterval(startQueueWorker, 10000);
  
  // Start email worker if password is configured
  if (EMAIL_CONFIG.password) {
    console.log('[EMAIL] Worker auto-poll enabled every 5 minutes');
    startEmailWorker();
  } else {
    console.log('[EMAIL] Email password not configured - manual check only');
  }
});
