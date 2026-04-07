// Patient Routes - handle patient lookup and creation
const express = require('express');
const router = express.Router();
const patientModel = require('../models/patient.model');

// POST /api/patient/match
router.post('/match', async (req, res) => {
  let { dob, lastName, healthCardNo } = req.body || {};
  const rawHc = String(healthCardNo || '').trim();
  const trimmedLastName = String(lastName || '').trim();
  
  console.log('[MATCH] Request:', { dob, lastName: trimmedLastName, healthCardNo: rawHc });
  
  if (!rawHc && (!dob || !trimmedLastName)) {
    console.log('[MATCH] Rejected: missing required match inputs');
    return res.status(400).json({ error: 'healthCardNo or (dob and lastName) required' });
  }

  try {
    const matches = await patientModel.matchPatient(dob, lastName, healthCardNo);
    res.json(matches);
  } catch (err) {
    console.error('[MATCH] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/patient/create
router.post('/create', async (req, res) => {
  const payload = req.body || {};

  try {
    const patientId = await patientModel.createPatient(payload);
    res.json({ success: true, patientId });
  } catch (err) {
    console.error('[PATIENT] Create error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
