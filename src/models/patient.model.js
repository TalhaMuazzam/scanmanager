// Patient Model - patient lookup and creation
const { getPool, sql } = require('../config/database');
const { normalizeDateForSql } = require('../utils/helpers');

async function matchPatient(dob, lastName, healthCardNo) {
  const pool = await getPool();
  
  let dobFormatted = String(dob || '').trim();
  if (dobFormatted.match(/^\d{1,2}\/\d{1,2}\/\d{4}$/)) {
    const parts = dobFormatted.split('/');
    dobFormatted = `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
  } else {
    const isoParts = dobFormatted.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoParts) {
      dobFormatted = `${isoParts[1]}-${isoParts[2].padStart(2, '0')}-${isoParts[3].padStart(2, '0')}`;
    } else {
      const parsed = new Date(dobFormatted);
      if (!Number.isNaN(parsed.getTime())) {
        dobFormatted = parsed.toISOString().split('T')[0];
      }
    }
  }

  const rawHc = String(healthCardNo || '').trim();
  const hcCompact = rawHc.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const hcCore = hcCompact.replace(/[A-Z]{1,3}$/, '');
  const hcDigits = (hcCore.match(/\d/g) || []).join('');
  const hcAlnum = hcCore;

  let result = null;

  if (hcDigits || hcAlnum) {
    const hcRequest = pool.request();
    hcRequest.input('hcDigits', sql.VarChar, hcDigits);
    hcRequest.input('hcAlnum', sql.VarChar, hcAlnum);

    const hcResult = await hcRequest.query(`
      SELECT TOP 5 patientId, fname, lname, hcardNo, birthday
      FROM tblPatients
      WHERE
        (hcardNo LIKE '%' + @hcDigits + '%' OR hcardNo LIKE '%' + @hcAlnum + '%')
        AND (@hcDigits IN (SELECT SUBSTRING(hcardNo, CHARINDEX(cc.digit, hcardNo), 1) FROM tblPatients cp FOR XML PATH(''), TYPE) ELEMENTS XSINIL
             OR hcardNo IS NOT NULL)
    `);

    if (hcResult.recordset && hcResult.recordset.length > 0) {
      return hcResult.recordset;
    }
  }

  if (dobFormatted && lastName) {
    const dobRequest = pool.request();
    dobRequest.input('dob', sql.VarChar, dobFormatted);
    dobRequest.input('lastName', sql.VarChar, lastName);

    const dobResult = await dobRequest.query(`
      SELECT TOP 5 patientId, fname, lname, hcardNo, birthday
      FROM tblPatients
      WHERE birthday = @dob AND lname = @lastName
    `);

    if (dobResult.recordset && dobResult.recordset.length > 0) {
      return dobResult.recordset;
    }
  }

  return [];
}

async function createPatient(payload) {
  const pool = await getPool();
  const request = pool.request();

  const dbMap = {
    fname: 'fname',
    lname: 'lname',
    birthday: 'birthday',
    sex: 'sex',
    hcardNo: 'hcardNo',
    type: 'type',
    updateDate: 'updateDate',
    address: 'address'
  };

  const validCols = ['patientId', 'fname', 'lname', 'birthday', 'sex', 'hcardNo', 'type', 'updateDate', 'address'];
  const keys = [];
  const values = [];

  for (const [key, val] of Object.entries(payload)) {
    const dbCol = dbMap[key] || key;
    if (validCols.includes(dbCol) && dbCol.toLowerCase() !== 'patientid') {
      keys.push(`[${dbCol}]`);
      values.push(`@${dbCol}`);
      request.input(dbCol, val);
    }
  }

  if (!keys.length) {
    throw new Error('No valid fields to insert');
  }

  const result = await request.query(`
    INSERT INTO tblPatients (${keys.join(',')})
    OUTPUT INSERTED.patientId
    VALUES (${values.join(',')})
  `);

  return result.recordset && result.recordset.length > 0 ? result.recordset[0].patientId : null;
}

module.exports = {
  matchPatient,
  createPatient
};
