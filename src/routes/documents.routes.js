// Document Routes - handle uploads and queue management
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const config = require('../config/environment');
const queueModel = require('../models/queue.model');
const { startQueueWorker } = require('../services/queue.service');

// Configure multer for PDF uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, config.UPLOAD_DIR),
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

// POST /api/documents/upload-batch - upload folder and queue all PDFs
router.post('/upload-batch', upload.array('pdfs', 500), async (req, res) => {
  try {
    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({ error: 'No PDF files uploaded' });
    }

    const insertedRows = [];
    for (const file of files) {
      const row = await queueModel.insertQueueEntry(file.path, file.filename);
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
router.post('/process', async (req, res) => {
  startQueueWorker();
  res.json({ success: true, message: 'Queue worker started' });
});

// GET /api/documents/status
router.get('/status', async (req, res) => {
  try {
    const status = await queueModel.getQueueStatus();
    res.json({
      queued: status.Queued || 0,
      processing: status.Processing || 0,
      under_review: status.UnderReview || 0,
      completed: status.Completed || 0,
      failed: status.Failed || 0,
      total: status.Total || 0
    });
  } catch (err) {
    console.error('[DOCUMENTS] Status error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/queue/all
router.get('/queue/all', async (req, res) => {
  try {
    const items = await queueModel.getAllQueueItems();
    res.json(items);
  } catch (err) {
    console.error('[QUEUE] Get all error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/queue/ready
router.get('/queue/ready', async (req, res) => {
  try {
    const items = await queueModel.getQueueItemsByStatus('Under Review');
    res.json(items);
  } catch (err) {
    console.error('[QUEUE] Get ready error:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/:id - get single document details
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const items = await queueModel.getAllQueueItems();
    const doc = items.find(d => d.DocumentQueue_id == id);
    
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }
    
    res.json(doc);
  } catch (err) {
    console.error('[DOCUMENTS] Get error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
