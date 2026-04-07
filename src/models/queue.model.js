// Queue Database Models
const { getPool, sql } = require('../config/database');
const { normalizeDateForSql } = require('../utils/helpers');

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
        PatientName,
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
        0
      )
    `);

  return result.recordset[0];
}

async function getQueuedItems() {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT TOP 1 *
    FROM tblDocumentInQueue
    WHERE status = 'Queued'
    ORDER BY ArrivalinQueue_timestamp ASC
  `);

  return result.recordset;
}

async function updateQueueStatus(queueId, status) {
  const pool = await getPool();
  await pool.request()
    .input('queueId', sql.Int, queueId)
    .input('status', sql.VarChar(50), status)
    .query(`
      UPDATE tblDocumentInQueue
      SET status = @status
      WHERE DocumentQueue_id = @queueId
    `);
}

async function updateQueueWithExtraction(queueId, extractedData) {
  const pool = await getPool();
  
  const updateReq = pool.request()
    .input('queueId', sql.Int, queueId)
    .input('Document_Type', sql.VarChar(100), extractedData.Type || null)
    .input('ReportDate', sql.Date, normalizeDateForSql(extractedData.ReportDate))
    .input('ReferringMD', sql.VarChar(150), extractedData.ReferringMD || null)
    .input('SourceHospitalName', sql.VarChar(200), extractedData.SourceHospitalName || null)
    .input('SourceHospitalAddress', sql.VarChar(300), extractedData.SourceHospitalAddress || null)
    .input('PatientName', sql.VarChar(150), extractedData.PatientName || null)
    .input('PatientDOB', sql.Date, normalizeDateForSql(extractedData.PatientDOB))
    .input('PatientAddress', sql.VarChar(300), extractedData.PatientAddress || null)
    .input('Gender', sql.VarChar(20), extractedData.Gender || null)
    .input('HealthCardNo', sql.VarChar(50), extractedData.HealthCardNumber || null)
    .input('AccessionNumber', sql.VarChar(100), extractedData.AccessionNumber || null)
    .input('PatientMD', sql.VarChar(150), extractedData.PatientMD || null)
    .input('Priority', sql.VarChar(50), extractedData.Priority || null);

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
      PatientName = @PatientName,
      PatientDOB = @PatientDOB,
      PatientAddress = @PatientAddress,
      Gender = @Gender,
      HealthCardNo = @HealthCardNo,
      AccessionNumber = @AccessionNumber,
      PatientMD = @PatientMD,
      Priority = @Priority
    WHERE DocumentQueue_id = @queueId
  `);
}

async function getQueueStatus() {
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

  return result.recordset[0] || {};
}

async function getAllQueueItems() {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT *
    FROM tblDocumentInQueue
    ORDER BY ArrivalinQueue_timestamp DESC
  `);

  return result.recordset || [];
}

async function getQueueItemsByStatus(status) {
  const pool = await getPool();
  const result = await pool.request()
    .input('status', sql.VarChar(50), status)
    .query(`
      SELECT *
      FROM tblDocumentInQueue
      WHERE status = @status
      ORDER BY ArrivalinQueue_timestamp DESC
    `);

  return result.recordset || [];
}

module.exports = {
  insertQueueEntry,
  getQueuedItems,
  updateQueueStatus,
  updateQueueWithExtraction,
  getQueueStatus,
  getAllQueueItems,
  getQueueItemsByStatus
};
