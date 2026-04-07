// Queue Service - orchestrates document queue processing
const queueModel = require('../models/queue.model');
const { runExtraction } = require('./extraction.service');
const { getPool } = require('../config/database');

let queueWorkerRunning = false;

async function processSingleQueueItem(item) {
  const pool = await getPool();

  await queueModel.updateQueueStatus(item.DocumentQueue_id, 'Processing');
  console.log(`[QUEUE] Processing ID ${item.DocumentQueue_id} :: ${item.Pdf_scanned}`);

  try {
    const extracted = await runExtraction(item.Pdf_scanned);
    await queueModel.updateQueueWithExtraction(item.DocumentQueue_id, extracted);
    console.log(`[QUEUE] ID ${item.DocumentQueue_id} moved to Under Review`);
  } catch (err) {
    console.error(`[QUEUE] ID ${item.DocumentQueue_id} failed:`, err.message);
    await pool.request()
      .input('queueId', require('mssql').Int, item.DocumentQueue_id)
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
    while (true) {
      const items = await queueModel.getQueuedItems();

      if (!items.length) {
        break;
      }

      const item = items[0];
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

function isQueueWorkerRunning() {
  return queueWorkerRunning;
}

module.exports = {
  processSingleQueueItem,
  startQueueWorker,
  isQueueWorkerRunning,
  processQueueLoop
};
