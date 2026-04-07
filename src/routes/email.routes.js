// Email Routes - handle email checking and configuration
const express = require('express');
const router = express.Router();
const { checkEmailForPDFs, getEmailConfig } = require('../services/email.service');

// POST /api/email/check - manual trigger email check
router.post('/check', async (req, res) => {
  try {
    await checkEmailForPDFs();
    res.json({ success: true, message: 'Email check triggered' });
  } catch (err) {
    console.error('[EMAIL] Request error:', err);
    res.status(500).json({ message: 'Failed to check email' });
  }
});

// GET /api/email/status
router.get('/status', (req, res) => {
  const EMAIL_CONFIG = getEmailConfig();
  res.json({
    status: 'idle',
    email: EMAIL_CONFIG.email,
    lastCheck: new Date().toISOString()
  });
});

module.exports = router;
