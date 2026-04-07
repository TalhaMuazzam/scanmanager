// Authentication Model - staff authentication
const { getPool, sql } = require('../config/database');

async function getStaffByUsername(userName) {
  const pool = await getPool();
  const result = await pool.request()
    .input('userName', sql.VarChar, userName)
    .query(`
      SELECT staffID, fname, lname, userName, staffPassword
      FROM tblStaff
      WHERE userName = @userName
    `);

  return result.recordset && result.recordset.length > 0 ? result.recordset[0] : null;
}

function generateToken(staffId, userName) {
  const payload = {
    staffId,
    userName,
    timestamp: Date.now()
  };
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

module.exports = {
  getStaffByUsername,
  generateToken,
  verifyToken
};
