// Environment Configuration
require('dotenv').config();

module.exports = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: process.env.PORT || 3001,
  
  // Database
  DB: {
    user: process.env.SQL_UID || 'sa',
    password: process.env.SQL_PWD || 'Talha116',
    server: process.env.SQL_SERVER || 'localhost\\SQLEXPRESS',
    database: process.env.SQL_DATABASE || 'Alembico',
    options: {
      encrypt: false,
      trustServerCertificate: true
    }
  },

  // Email
  EMAIL: {
    address: process.env.EMAIL_ADDRESS || 'talhamuazzam@gmail.com',
    password: process.env.EMAIL_PASSWORD || '',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true
  },

  // FTP (for completed PDFs)
  FTP: {
    host: '216.172.39.26',
    user: 'talha',
    password: 'Talha77860_1',
    port: 21,
    secure: false,
    baseDir: '/PDFs'
  },

  // Paths
  UPLOAD_DIR: process.env.UPLOAD_DIR || './uploads',
  COMPLETED_DIR: process.env.COMPLETED_DIR || './completed',

  // Services
  EXTRACTION_SCRIPT: './extraction_service_new.py',
  VENV_PYTHON: './.venv/Scripts/python.exe',

  // Polling intervals (in ms)
  QUEUE_WORKER_INTERVAL: 10000, // 10 seconds
  EMAIL_WORKER_INTERVAL: 20000, // 20 seconds (periodic after initial)
  EMAIL_INITIAL_CHECK_ENABLED: true
};
