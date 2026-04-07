// Authentication Routes
const express = require('express');
const router = express.Router();
const authModel = require('../models/auth.model');

router.post('/login', async (req, res) => {
  try {
    const { userName, staffPassword } = req.body || {};

    if (!userName || !staffPassword) {
      return res.status(400).json({ message: 'Username and password required' });
    }

    const staff = await authModel.getStaffByUsername(userName);

    if (!staff) {
      return res.status(401).json({ message: 'Invalid username or password' });
    }

    // Compare password (in production, use bcrypt)
    if (staff.staffPassword !== staffPassword) {
      return res.status(401).json({ message: 'Invalid username or password' });
    }

    const token = authModel.generateToken(staff.staffID, staff.userName);
    const staffName = `${staff.fname || ''} ${staff.lname || ''}`.trim();

    res.json({
      success: true,
      token,
      staffId: staff.staffID,
      userName: staff.userName,
      staffName
    });
  } catch (err) {
    console.error('[AUTH] Login error:', err);
    res.status(500).json({ message: 'Server error during login' });
  }
});

router.get('/verify/:token', (req, res) => {
  const { token } = req.params;
  const payload = authModel.verifyToken(token);

  if (!payload) {
    return res.status(401).json({ valid: false });
  }

  res.json({ valid: true, payload });
});

module.exports = router;
