// Database Connection Pool Manager
const sql = require('mssql');
const config = require('./environment');

let poolPromise = null;

async function getPool() {
  if (!poolPromise) {
    poolPromise = sql.connect(config.DB);
    console.log('[DB] Connected to SQL Server: ' + config.DB.database);
  }
  return poolPromise;
}

async function closePool() {
  if (poolPromise) {
    try {
      const pool = await poolPromise;
      await pool.close();
      poolPromise = null;
      console.log('[DB] Connection pool closed');
    } catch (err) {
      console.error('[DB] Error closing pool:', err);
    }
  }
}

module.exports = {
  getPool,
  closePool,
  sql
};
