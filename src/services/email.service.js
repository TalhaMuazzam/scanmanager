// Email Service - handles Gmail IMAP integration and PDF extraction
const Imap = require('imap');
const fs = require('fs');
const path = require('path');
const config = require('../config/environment');
const queueModel = require('../models/queue.model');

let emailWorkerRunning = false;
let emailCheckInterval = null;
let processedEmailUids = new Set();
let emailCheckIsInitial = true;

const uploadDir = config.UPLOAD_DIR;
fs.mkdirSync(uploadDir, { recursive: true });

function getEmailConfig() {
  return {
    email: config.EMAIL.address,
    password: config.EMAIL.password,
    imapHost: config.EMAIL.imapHost,
    imapPort: config.EMAIL.imapPort,
    imapSecure: config.EMAIL.imapSecure,
    provider: 'gmail'
  };
}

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

    let filename = null;
    if (structure.params?.name) {
      filename = structure.params.name;
    } else if (structure.disposition?.params?.filename) {
      filename = structure.disposition.params.filename;
    } else if (structure.params?.filename) {
      filename = structure.params.filename;
    }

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

async function downloadAttachment(imap, uid, attachment) {
  return new Promise((resolve, reject) => {
    console.log(`[EMAIL] Fetching email ${uid} to extract PDF: ${attachment.filename}`);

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

            const lines = emailContent.split('\n');
            let pdfStartLine = -1;
            const filename = attachment.filename;

            for (let i = 0; i < lines.length; i++) {
              if (lines[i].includes('filename') && lines[i].includes(filename)) {
                console.log(`[EMAIL] Found filename at line ${i}`);
                for (let j = i; j < Math.min(i + 10, lines.length); j++) {
                  if (lines[j].toLowerCase().includes('base64')) {
                    pdfStartLine = j + 2;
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

            let base64Data = '';
            for (let i = pdfStartLine; i < lines.length; i++) {
              const line = lines[i].trim();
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

            const buffer = Buffer.from(base64Data, 'base64');
            console.log(`[EMAIL] Decoded to ${buffer.length} bytes`);

            const filePath = path.join(uploadDir, `${Date.now()}_${filename}`);
            await fs.promises.writeFile(filePath, buffer);
            console.log(`[EMAIL] ✓ Downloaded PDF: ${filename} (${buffer.length} bytes)`);

            const queueResult = await queueModel.insertQueueEntry(filePath, filename);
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

async function downloadEmailAttachments(imap, uid, shouldMarkAsRead = true) {
  return new Promise((resolve) => {
    const f = imap.fetch(uid, { bodies: 'HEADER.FIELDS (FROM SUBJECT)', struct: true });

    let emailInfo = { from: 'Unknown', subject: 'Unknown' };
    let attachments = [];

    f.on('message', (msg) => {
      msg.on('body', (stream) => {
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
        if (attrs.struct) {
          findPdfAttachments(attrs.struct, attachments);
        }
      });

      msg.on('end', async () => {
        if (shouldMarkAsRead) {
          imap.addFlags(uid, ['\\Seen'], (err) => {
            if (err && err.message && err.message.includes('READ-ONLY')) {
              // Expected for periodic checks
            } else if (err) {
              console.error('[EMAIL] Error marking as read:', err.message);
            }
          });
        }

        if (attachments.length > 0) {
          console.log(`[EMAIL] ✓ Found PDFs in email from: ${emailInfo.from}`);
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

    f.on('error', () => {
      resolve();
    });
  });
}

async function checkEmailForPDFs(isInitialCheck = false) {
  if (emailWorkerRunning) return;
  emailWorkerRunning = true;

  try {
    const EMAIL_CONFIG = getEmailConfig();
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

    await new Promise((resolve, reject) => {
      imap.on('ready', () => resolve());
      imap.on('error', (err) => reject(err));
      imap.connect();
    });

    const openReadOnly = !isInitialCheck;
    const box = await new Promise((resolve, reject) => {
      imap.openBox('INBOX', openReadOnly, (err, box) => {
        if (err) reject(err);
        else resolve(box);
      });
    });

    if (!isInitialCheck) {
      console.log(`[EMAIL] PERIODIC: Forcing mailbox refresh (total: ${box.messages})`);
      await new Promise((resolve) => {
        imap.status('INBOX', (err, mailbox) => {
          if (!err) {
            console.log(`[EMAIL] PERIODIC: Mailbox refreshed - ${mailbox.messages} total messages`);
          }
          resolve();
        });
      });
    }

    const today = new Date();
    const day = String(today.getDate()).padStart(2, '0');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[today.getMonth()];
    const year = today.getFullYear();
    const todayStr = `${day}-${month}-${year}`;

    let searchCriteria;
    if (isInitialCheck) {
      console.log(`[EMAIL] INITIAL CHECK - Getting all emails since: ${todayStr}`);
      searchCriteria = [['SINCE', todayStr]];
    } else {
      console.log(`[EMAIL] PERIODIC CHECK - Getting unseen emails and any since: ${todayStr}`);
      searchCriteria = ['UNSEEN'];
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

    console.log(`[EMAIL] Processing ${newUids.length} email(s) in parallel...`);
    await Promise.all(
      newUids.map(uid =>
        downloadEmailAttachments(imap, uid, isInitialCheck)
          .then(() => {
            processedEmailUids.add(uid);
          })
          .catch(err => {
            console.error(`[EMAIL] Error processing UID ${uid}:`, err.message);
            processedEmailUids.add(uid);
          })
      )
    );

    imap.end();
    console.log(`[EMAIL] ${checkType} check completed`);
  } catch (err) {
    console.error('[EMAIL] Error checking email:', err.message);
  } finally {
    emailWorkerRunning = false;
  }
}

function startEmailWorker() {
  console.log('[EMAIL] Starting email worker - performing initial check...');
  checkEmailForPDFs(true).then(() => {
    console.log('[EMAIL] Initial check complete - switching to 20-second periodic checks');
    emailCheckIsInitial = false;
  }).catch(err => {
    console.error('[EMAIL] Initial check error:', err);
  });

  if (!emailCheckInterval) {
    emailCheckInterval = setInterval(() => {
      checkEmailForPDFs(false).catch(err => {
        console.error('[EMAIL] Periodic check error:', err);
      });
    }, 20 * 1000);
  }
}

module.exports = {
  checkEmailForPDFs,
  startEmailWorker,
  getEmailConfig
};
