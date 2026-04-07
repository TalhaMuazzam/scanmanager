const pdfFolderBtn = document.querySelector('.btn-folder');
const pdfInput = pdfFolderBtn ? pdfFolderBtn.querySelector('input') : null;
const pdfFilesInput = document.getElementById('pdfFiles');
const processQueueBtn = document.getElementById('processQueueBtn');
const downloadBtn = document.getElementById('downloadBtn');
const markReviewedBtn = document.getElementById('markReviewedBtn');
const canvas = document.getElementById('pdfCanvas');
const ctx = canvas && canvas.getContext('2d');
const pdfContainer = document.getElementById('pdfContainer');
const pageInfo = document.getElementById('pageInfo');
const queueList = document.getElementById('queueList');
const reviewList = document.getElementById('reviewList');
const patientIdDisplay = document.getElementById('patientIdDisplay');
const attributesList = document.querySelector('.attributes-list');
const searchPatientBtn = document.getElementById('searchPatientBtn');
const createPatientBtn = document.getElementById('createPatientBtn');
const matchResultsContainer = document.querySelector('.match-results');
const patientTable = document.getElementById('patientTable');
const createFormContainer = document.querySelector('.create-form');
const fileTitle = document.getElementById('fileTitle');
const zoomOutBtn = document.getElementById('zoomOutBtn');
const zoomResetBtn = document.getElementById('zoomResetBtn');
const zoomInBtn = document.getElementById('zoomInBtn');
const zoomValue = document.getElementById('zoomValue');

function resolveApiBase() {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('apiBase');
  if (fromQuery) {
    localStorage.setItem('apiBase', fromQuery);
    return fromQuery;
  }

  const fromStorage = localStorage.getItem('apiBase');
  if (fromStorage) {
    return fromStorage;
  }

  const host = window.location.hostname || '';
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  if (isLocal) {
    return 'http://localhost:3001';
  }

  // Hosted frontend fallback. Set via ?apiBase=... on first load, then it is persisted.
  return window.location.origin;
}

const API_BASE = resolveApiBase();

// Authentication helper
function getAuthToken() {
  return localStorage.getItem('authToken');
}

function getStaffName() {
  return localStorage.getItem('userName') || 'Staff Member';
}

function isAuthenticated() {
  return !!getAuthToken();
}

function logout() {
  localStorage.removeItem('authToken');
  localStorage.removeItem('staffName');
  window.location.href = 'login.html';
}

// Check authentication on page load
window.addEventListener('load', () => {
  if (!isAuthenticated()) {
    window.location.href = 'login.html';
    return;
  }

  // Display staff name
  const staffNameDisplay = document.getElementById('staffNameDisplay');
  if (staffNameDisplay) {
    staffNameDisplay.textContent = 'Logged in as: ' + getStaffName();
  }

  // Setup logout button
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', logout);
  }

  // DEBUG: Log button state
  console.log('Page loaded. Button states:', {
    createPatientBtn: createPatientBtn,
    createPatientBtnDisabled: createPatientBtn ? createPatientBtn.disabled : 'N/A',
    createPatientBtnVisible: createPatientBtn ? (window.getComputedStyle(createPatientBtn).display) : 'N/A'
  });
});

const DB_TO_UI_FIELDS = {
  Document_Type: 'Type',
  ReportDate: 'ReportDate',
  ReferringMD: 'ReferringMD',
  SourceHospitalName: 'SourceHospitalName',
  SourceHospitalAddress: 'SourceHospitalAddress',
  PatientFname: 'PatientFname',
  PatientLname: 'PatientLname',
  PatientDOB: 'PatientDOB',
  HealthCardNo: 'HealthCardNumber',
  Gender: 'Gender',
  AccessionNumber: 'AccessionNumber',
  PatientMD: 'PatientMD',
  Priority: 'Priority',
  PatientAddress: 'PatientAddress'
};

const ACTION_OPTIONS = [
  { value: 'accept', label: 'Accept' },
  { value: 'reject', label: 'Reject' },
  { value: 'pretest', label: 'Order Pre-Consult Test' },
  { value: 'notify', label: 'Notify Physician' },
  { value: 'schedule', label: 'Schedule Appointment' },
  { value: 'attach', label: 'Attach To Patient Profile' }
];

let allQueueRows = [];
let underReviewRows = [];
let finishedRows = [];
let currentQueueId = null;
let localPdfFilesByName = {};
let corrections = {};
let edited = {};
let validations = {};
let pollIntervalId = null;
let isEditingAttributes = false;
let pdfZoom = 1.35;
let currentRenderQueueId = null;
let currentRenderSignature = null;
let collapsedSections = {};

function isModalOpen() {
  return !!document.querySelector('.modal:not(.hidden)');
}

function buildRowSignature(row) {
  if (!row) return '';
  const shape = {
    id: row.DocumentQueue_id,
    status: row.status,
    Document_Type: row.Document_Type,
    ReportDate: row.ReportDate,
    ReferringMD: row.ReferringMD,
    SourceHospitalName: row.SourceHospitalName,
    SourceHospitalAddress: row.SourceHospitalAddress,
    PatientName: row.PatientName,
    PatientDOB: row.PatientDOB,
    HealthCardNo: row.HealthCardNo,
    Gender: row.Gender,
    AccessionNumber: row.AccessionNumber,
    PatientMD: row.PatientMD,
    Priority: row.Priority,
    PatientAddress: row.PatientAddress,
    updated_manually: row.updated_manually,
    finalized: row.Finalized_timestamp
  };
  return JSON.stringify(shape);
}

function queueKey(id) {
  return String(id);
}

function mapQueueRowToAttributes(row) {
  const obj = {};
  for (const [dbKey, uiKey] of Object.entries(DB_TO_UI_FIELDS)) {
    let v = row[dbKey] == null ? '' : row[dbKey];
    if (uiKey === 'ReportDate' || uiKey === 'PatientDOB') {
      v = toInputDateString(v);
    }
    // Combine PatientFname and PatientLname into PatientName for display
    if (uiKey === 'PatientFname') {
      const fname = row.PatientFname || '';
      const lname = row.PatientLname || '';
      obj.PatientName = `${fname} ${lname}`.trim();
      continue;
    }
    if (uiKey === 'PatientLname') {
      continue; // Skip since we handled it above
    }
    obj[uiKey] = v;
  }
  return obj;
}

function toInputDateString(v) {
  if (!v) return '';
  try {
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    return d.toISOString().split('T')[0];
  } catch (err) {
    return String(v);
  }
}

function isClickableItem(row) {
  // All items are clickable - Queue, Processing, Under Review, Extracted, Completed, Failed, Finalized
  return !!row;
}

function isUnderReview(row) {
  // Check if item is in Under Review status (for validation logic)
  return row && row.status === 'Under Review';
}

function isFromToday(row) {
  // Check if the item's completed/finalized date is today
  if (!row) return false;
  
  // Try to use Finalized_Date or created_at or last modified timestamp
  const dateStr = row.Finalized_Date || row.Finalized_timestamp || row.created_at;
  if (!dateStr) return false;
  
  try {
    const itemDate = new Date(dateStr);
    const today = new Date();
    
    return itemDate.getFullYear() === today.getFullYear() &&
           itemDate.getMonth() === today.getMonth() &&
           itemDate.getDate() === today.getDate();
  } catch (err) {
    return false;
  }
}

function formatDateToMMDD(date) {
  if (!date) return '';
  try {
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const year = d.getFullYear();
    return `${month}-${day}-${year}`;
  } catch (err) {
    return '';
  }
}

function isStaleItem(row) {
  if (!row) return false;
  const dateField = row.ArrivalinQueue_timestamp || row.created_at;
  if (!dateField) return false;
  const now = new Date();
  const created = new Date(dateField);
  const hoursOld = (now.getTime() - created.getTime()) / (1000 * 60 * 60);
  return hoursOld > 24;
}

function isUrgent(row) {
  return row && (row.Priority === 'Urgent' || row.Priority === 'urgent' || row.Urgent === true || row.urgent === true);
}

function getRowStatus(row) {
  return row ? String(row.status || '').toLowerCase() : '';
}

function categorizeQueueRows(allRows) {
  const queue = [];
  const review = [];
  const finished = [];

  for (const row of (allRows || [])) {
    const status = getRowStatus(row);
    
    console.log(`[QUEUE CATEGORIZE] Row ${row.DocumentQueue_id}: raw status='${row.status}', normalized='${status}'`);
    
    // Queue: Queued, Processing
    if (status === 'queued' || status === 'processing') {
      queue.push(row);
    }
    // Draft/For Review: Under Review, Extracted
    else if (status === 'under review' || status === 'extracted') {
      review.push(row);
    }
    // Finished/Submitted: Completed, Failed, Finalized
    else if (status === 'completed' || status === 'failed' || status === 'finalized') {
      finished.push(row);
    }
  }

  console.log(`[QUEUE CATEGORIZE] Total: Queue=${queue.length}, Review=${review.length}, Finished=${finished.length}`);
  return { queue, review, finished };
}

function normalizeStatusClass(status) {
  return String(status || '').toLowerCase().replace(/\s+/g, '');
}

function normalizeDobForMatch(value) {
  if (!value) return '';
  const s = String(value).trim();
  if (!s) return '';

  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdy) {
    const m = mdy[1].padStart(2, '0');
    const d = mdy[2].padStart(2, '0');
    return `${mdy[3]}-${m}-${d}`;
  }

  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }

  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toISOString().split('T')[0];
  }

  return s;
}

async function apiGet(path) {
  const token = getAuthToken();
  const res = await fetch(API_BASE + path, {
    headers: token ? { 'x-auth-token': token } : {}
  });
  if (!res.ok) {
    if (res.status === 401) {
      logout();
      throw new Error('Session expired. Please login again.');
    }
    throw new Error(`${path} failed: ${res.status}`);
  }
  return res.json();
}

async function apiPost(path, body) {
  const token = getAuthToken();
  const res = await fetch(API_BASE + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { 'x-auth-token': token })
    },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      logout();
      throw new Error('Session expired. Please login again.');
    }
    throw new Error(data.error || `${path} failed`);
  }
  return data;
}

async function apiPatch(path, body) {
  const token = getAuthToken();
  const res = await fetch(API_BASE + path, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { 'x-auth-token': token })
    },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      logout();
      throw new Error('Session expired. Please login again.');
    }
    throw new Error(data.error || `${path} failed`);
  }
  return data;
}

async function apiDelete(path) {
  const token = getAuthToken();
  const res = await fetch(API_BASE + path, {
    method: 'DELETE',
    headers: token ? { 'x-auth-token': token } : {}
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      logout();
      throw new Error('Session expired. Please login again.');
    }
    throw new Error(data.error || `${path} failed`);
  }
  return data;
}

function getCurrentQueueRow() {
  const allRows = [...allQueueRows, ...underReviewRows, ...finishedRows];
  return allRows.find(r => r.DocumentQueue_id === currentQueueId) || null;
}

function setActionStateForRow(row) {
  const canAct = !!row && isUnderReview(row);
  const hasRow = !!row;
  console.log('setActionStateForRow called:', {row, canAct, hasRow});
  if (searchPatientBtn) {
    searchPatientBtn.disabled = !canAct;
    console.log('searchPatientBtn.disabled =', searchPatientBtn.disabled);
  }
  if (createPatientBtn) {
    createPatientBtn.disabled = false; // FORCE ENABLE FOR TESTING
    console.log('createPatientBtn.disabled = false (FORCED FOR TESTING)');
  }
  markReviewedBtn.disabled = !canAct;
}

function clearRightPanel(message) {
  attributesList.innerHTML = '';
  patientIdDisplay.value = '';
  showInlineNotice('', 'info');
  const matchBox = document.getElementById('matchResultsContainer');
  const table = document.getElementById('patientTable');
  const attachBtn = document.getElementById('attachDocBtn');
  if (matchBox) {
    matchBox.classList.add('hidden');
  }
  if (table) {
    table.innerHTML = '';
  }
  if (attachBtn) {
    attachBtn.classList.add('hidden');
    attachBtn.disabled = false;
    attachBtn.style.opacity = '1';
    attachBtn.style.cursor = 'pointer';
    attachBtn.textContent = '➕';
    attachBtn.title = 'Attach Document';
  }
  if (message) {
    fileTitle.textContent = message;
  }
  setActionStateForRow(null);
}

function showInlineNotice(message, tone = 'info') {
  const panel = document.getElementById('validationPanel');
  if (!panel) return;
  let status = document.getElementById('matchStatusText');
  if (!status) {
    status = document.createElement('div');
    status.id = 'matchStatusText';
    status.className = 'match-status';
    const header = panel.querySelector('.panel-header');
    if (header && header.nextSibling) {
      panel.insertBefore(status, header.nextSibling);
    } else {
      panel.appendChild(status);
    }
  }
  status.textContent = message || '';
  status.style.display = message ? 'block' : 'none';
  status.classList.remove('error', 'info');
  status.classList.add(tone === 'error' ? 'error' : 'info');
}

function makeQueueItem(row, isActive, clickHandler, includeDelete, section) {
  const clickable = isClickableItem(row);
  const wrapper = document.createElement('div');
  wrapper.className = 'queue-item-wrapper' + (isActive ? ' active' : '') + (clickable ? '' : ' locked');

  // First row: Date, Status, ID, and Icons
  const head = document.createElement('div');
  head.className = 'queue-item-header';

  const dateStr = formatDateToMMDD(row.ArrivalinQueue_timestamp || row.created_at);
  if (dateStr) {
    const dateEl = document.createElement('span');
    dateEl.className = 'queue-item-date';
    dateEl.textContent = dateStr;
    head.appendChild(dateEl);
  }

  const status = document.createElement('span');
  status.className = 'queue-item-status ' + normalizeStatusClass(row.status);
  status.textContent = row.status || 'Unknown';
  head.appendChild(status);

  const idChip = document.createElement('span');
  idChip.className = 'queue-item-id';
  idChip.textContent = `#${row.DocumentQueue_id}`;
  head.appendChild(idChip);

  // Add urgent icon (red circle) for For Review section when marked urgent
  if (section === 'review' && isUrgent(row)) {
    const urgentIcon = document.createElement('span');
    urgentIcon.className = 'queue-item-icon urgent';
    urgentIcon.textContent = '🔴';
    urgentIcon.title = 'Urgent';
    head.appendChild(urgentIcon);
  }

  // Add stale icon (yellow circle) for all sections when older than 24 hours
  if (isStaleItem(row)) {
    const staleIcon = document.createElement('span');
    staleIcon.className = 'queue-item-icon stale';
    staleIcon.textContent = '🟡';
    staleIcon.title = 'Stale (older than 24 hours)';
    head.appendChild(staleIcon);
  }

  if (includeDelete && row.status !== 'Completed' && row.status !== 'Finalized') {
    const delBtn = document.createElement('button');
    delBtn.className = 'queue-item-delete-btn';
    delBtn.title = 'Remove from queue';
    delBtn.textContent = 'x';
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await apiDelete(`/api/documents/queue/${row.DocumentQueue_id}`);
        if (currentQueueId === row.DocumentQueue_id) {
          currentQueueId = null;
        }
        await refreshQueues(false);
      } catch (err) {
        console.error('Delete queue item failed:', err);
        alert(err.message || 'Failed to remove queue item');
      }
    });
    head.appendChild(delBtn);
  }

  // File name row
  const filename = document.createElement('div');
  filename.className = 'queue-item-filename';
  filename.textContent = row.documentName || row.Pdf_scanned || 'Unknown PDF';

  wrapper.appendChild(head);
  wrapper.appendChild(filename);

  wrapper.addEventListener('click', () => {
    if (!clickable) return;
    clickHandler();
  });

  return wrapper;
}

function renderAllQueue() {
  const queueList = document.getElementById('queueList');
  const badge = document.getElementById('queueCount');
  
  queueList.innerHTML = '';
  if (badge) badge.textContent = String(allQueueRows.length);

  for (const row of allQueueRows) {
    const item = makeQueueItem(
      row,
      row.DocumentQueue_id === currentQueueId,
      () => {
        currentQueueId = row.DocumentQueue_id;
        renderAllQueue();
        renderReviewQueue();
        renderFinishedQueue();
        loadCurrentFromQueue();
      },
      false,
      'queue'
    );
    queueList.appendChild(item);
  }
}

function renderReviewQueue() {
  const reviewList = document.getElementById('reviewList');
  const badge = document.getElementById('reviewCount');
  
  reviewList.innerHTML = '';
  if (badge) badge.textContent = String(underReviewRows.length);

  for (const row of underReviewRows) {
    const item = makeQueueItem(
      row,
      row.DocumentQueue_id === currentQueueId,
      () => {
        currentQueueId = row.DocumentQueue_id;
        renderAllQueue();
        renderReviewQueue();
        renderFinishedQueue();
        loadCurrentFromQueue();
      },
      false,
      'review'
    );
    reviewList.appendChild(item);
  }
}

function renderFinishedQueue() {
  const finishedList = document.getElementById('finishedList');
  if (!finishedList) return;
  const badge = document.getElementById('finishedCount');
  
  finishedList.innerHTML = '';
  
  // Show all finished items (don't filter by date)
  if (badge) badge.textContent = String(finishedRows.length);

  for (const row of finishedRows) {
    const item = makeQueueItem(
      row,
      row.DocumentQueue_id === currentQueueId,
      () => {
        currentQueueId = row.DocumentQueue_id;
        renderAllQueue();
        renderReviewQueue();
        renderFinishedQueue();
        loadCurrentFromQueue();
      },
      false,
      'finished'
    );
    finishedList.appendChild(item);
  }
}

async function refreshQueues(keepSelection = true) {
  const allRows = await apiGet('/api/documents/queue/all');
  const { queue, review, finished } = categorizeQueueRows(allRows || []);

  allQueueRows = queue;
  underReviewRows = review;
  finishedRows = finished;

  if (!keepSelection || !currentQueueId) {
    if (underReviewRows.length > 0) {
      currentQueueId = underReviewRows[0].DocumentQueue_id;
    } else if (allQueueRows.length > 0) {
      currentQueueId = allQueueRows[0].DocumentQueue_id;
    } else {
      currentQueueId = null;
    }
  } else {
    const allCombined = [...allQueueRows, ...underReviewRows, ...finishedRows];
    const stillExists = allCombined.some(r => r.DocumentQueue_id === currentQueueId);
    if (!stillExists) {
      if (underReviewRows.length > 0) {
        currentQueueId = underReviewRows[0].DocumentQueue_id;
      } else if (allQueueRows.length > 0) {
        currentQueueId = allQueueRows[0].DocumentQueue_id;
      } else if (finishedRows.length > 0) {
        currentQueueId = finishedRows[0].DocumentQueue_id;
      } else {
        currentQueueId = null;
      }
    }
  }

  renderAllQueue();
  renderReviewQueue();
  renderFinishedQueue();

  if (isEditingAttributes || isModalOpen() || !matchResultsContainer.classList.contains('hidden')) {
    return;
  }

  if (currentQueueId) {
    const row = getCurrentQueueRow();
    const nextSig = buildRowSignature(row);
    if (currentRenderQueueId !== currentQueueId || currentRenderSignature !== nextSig) {
      await loadCurrentFromQueue();
    }
  } else {
    clearRightPanel('No PDF loaded');
  }
}

async function renderPDF(file) {
  if (!file || !canvas || !ctx) return;

  const url = URL.createObjectURL(file);
  try {
    const loadingTask = pdfjsLib.getDocument(url);
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);

    const unscaled = page.getViewport({ scale: 1 });
    const fitWidth = Math.max(420, Math.floor((window.innerWidth || 1200) * 0.52));
    const fitHeight = Math.max(420, Math.floor((window.innerHeight || 900) * 0.78));
    const fitScale = Math.min(fitWidth / unscaled.width, fitHeight / unscaled.height, 3.2);
    const scale = fitScale * pdfZoom;

    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: scale * dpr });

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    if (pdfContainer) {
      pdfContainer.scrollTop = 0;
      pdfContainer.scrollLeft = 0;
    }
    pageInfo.textContent = `Page 1 / ${pdf.numPages}`;
  } catch (err) {
    console.error('PDF render error:', err);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function renderPDFFromUrl(url) {
  if (!url || !canvas || !ctx) return;
  try {
    const loadingTask = pdfjsLib.getDocument(url);
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);

    const unscaled = page.getViewport({ scale: 1 });
    const fitWidth = Math.max(420, Math.floor((window.innerWidth || 1200) * 0.52));
    const fitHeight = Math.max(420, Math.floor((window.innerHeight || 900) * 0.78));
    const fitScale = Math.min(fitWidth / unscaled.width, fitHeight / unscaled.height, 3.2);
    const scale = fitScale * pdfZoom;

    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: scale * dpr });

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    if (pdfContainer) {
      pdfContainer.scrollTop = 0;
      pdfContainer.scrollLeft = 0;
    }
    pageInfo.textContent = `Page 1 / ${pdf.numPages}`;
  } catch (err) {
    console.error('PDF url render error:', err);
    pageInfo.textContent = 'Unable to preview this PDF';
  }
}

function updateActionDropdown() {
  const actionSelect = document.getElementById('actionSelect');
  if (!actionSelect) return;
  
  const row = getCurrentQueueRow();
  if (!row) return;
  
  const docType = (row.Document_Type || '').toLowerCase();
  const isReferral = docType.includes('referral');
  const isReport = docType.includes('report') || docType.includes('imaging') || docType.includes('lab');
  
  const key = queueKey(currentQueueId);
  const selectedReferralType = corrections[key]?.ReferralType || '';
  const patientId = corrections[key]?.patientId || String(patientIdDisplay.value || '').replace(/\D/g, '');
  
  // Check if patient is attached
  const patientAttached = !!patientId;
  
  // Disable dropdown if no patient attached
  actionSelect.disabled = !patientAttached;
  
  // Build action options based on document type and referral type
  let actionOpts = [];
  let showMessage = '';
  
  if (!patientAttached) {
    showMessage = 'Attach to patient first';
  } else if (isReferral) {
    if (!selectedReferralType) {
      showMessage = 'Select referral type & attach to patient';
    } else if (selectedReferralType === 'Type A') {
      actionOpts = [{ value: 'schedule', label: 'Schedule Appointment With Physician' }];
    } else if (selectedReferralType === 'Type B' || selectedReferralType === 'Type C') {
      actionOpts = [{ value: 'diagnostic', label: 'Schedule Diagnostic Test' }];
    }
  } else if (isReport) {
    actionOpts = [
      { value: 'notify', label: 'Notify Physician' },
      { value: 'schedule', label: 'Schedule Appointment With Physician' }
    ];
  } else {
    actionOpts = [{ value: 'accept', label: 'Accept' }];
  }
  
  // Update dropdown options
  if (showMessage) {
    actionSelect.innerHTML = `<option value="">-- ${showMessage} --</option>`;
  } else {
    actionSelect.innerHTML = '<option value="">- Select Action -</option>';
    actionOpts.forEach(opt => {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      actionSelect.appendChild(o);
    });
  }
  
  // Reset to first option
  actionSelect.value = '';
}

function displayAttributes(queueId, obj, editable) {
  attributesList.innerHTML = '';

  const key = queueKey(queueId);
  if (!validations[key]) validations[key] = {};
  if (!corrections[key]) corrections[key] = {};

  // Categorize fields
  const patientInfoFields = ['PatientName', 'PatientDOB', 'Gender', 'HealthCardNumber', 'PatientAddress', 'PatientMD'];
  const dictationInfoFields = ['Type', 'ReportDate', 'ReferringMD', 'SourceHospitalName', 'SourceHospitalAddress', 'AccessionNumber', 'Priority'];
  const priorityOptions = ['Routine', 'Urgent'];

  // Helper to format field names for display
  const formatFieldLabel = (field) => {
    const labelMap = {
      'PatientName': 'Name',
      'PatientDOB': 'DOB',
      'PatientAddress': 'Address',
      'PatientMD': 'Family MD',
      'Gender': 'Gender',
      'HealthCardNumber': 'Health Card Number',
      'Type': 'Type',
      'ReportDate': 'Report Date',
      'ReferringMD': 'Referring MD',
      'SourceHospitalName': 'Hospital Name',
      'SourceHospitalAddress': 'Hospital Address',
      'AccessionNumber': 'Accession Number',
      'Priority': 'Priority'
    };
    return labelMap[field] || field;
  };

  // Helper to create attribute row
  const createAttrRow = (field, value) => {
    const row = document.createElement('div');
    row.className = 'attr';

    const keyEl = document.createElement('div');
    keyEl.className = 'key';
    keyEl.textContent = formatFieldLabel(field);

    let inputEl;
    const displayValue = corrections[key][field] !== undefined ? String(corrections[key][field]) : String(value ?? '');
    const isEmpty = !displayValue || displayValue.trim() === '';

    // Priority field with dropdown
    if (field === 'Priority' && editable) {
      inputEl = document.createElement('select');
      inputEl.innerHTML = '<option value="">- Select -</option>';
      priorityOptions.forEach(opt => {
        const optEl = document.createElement('option');
        optEl.value = opt;
        optEl.textContent = opt;
        inputEl.appendChild(optEl);
      });
      inputEl.value = displayValue;
    } else {
      inputEl = document.createElement('input');
      inputEl.type = 'text';
      inputEl.value = isEmpty ? '' : displayValue;
      inputEl.placeholder = isEmpty ? 'not found' : '';
      inputEl.disabled = !editable;
    }

    if (validations[key][field] === undefined) validations[key][field] = true;

    if (editable) {
      inputEl.addEventListener('focus', () => {
        isEditingAttributes = true;
      });

      const saveField = async () => {
        isEditingAttributes = false;
        if (!corrections[key]) corrections[key] = {};
        corrections[key][field] = inputEl.value;
        validations[key][field] = true;
        if (!edited[key]) edited[key] = {};
        edited[key][field] = true;
        try {
          await apiPatch(`/api/documents/queue/${queueId}`, { [field]: inputEl.value });
        } catch (err) {
          console.error('Field update failed:', err);
          alert('Failed to update queue field in DB');
        }
      };

      inputEl.addEventListener('blur', saveField);
      inputEl.addEventListener('change', saveField);
      if (inputEl.tagName === 'INPUT') {
        inputEl.addEventListener('keydown', async (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            inputEl.blur();
          }
        });
      }
    }

    row.appendChild(keyEl);
    row.appendChild(inputEl);
    return row;
  };

  // Patient Info Section
  const patientSection = document.createElement('div');
  patientSection.style.marginBottom = '20px';
  const patientTitle = document.createElement('h4');
  patientTitle.textContent = 'Patient Information';
  patientTitle.style.marginBottom = '10px';
  patientTitle.style.borderBottom = '1px solid #ddd';
  patientTitle.style.paddingBottom = '8px';
  patientSection.appendChild(patientTitle);

  for (const field of patientInfoFields) {
    if (obj[field] !== undefined) {
      patientSection.appendChild(createAttrRow(field, obj[field]));
    }
  }
  attributesList.appendChild(patientSection);

  // Dictation Info Section
  const dictationSection = document.createElement('div');
  const dictationTitle = document.createElement('h4');
  dictationTitle.textContent = 'Medical Information';
  dictationTitle.style.marginBottom = '10px';
  dictationTitle.style.borderBottom = '1px solid #ddd';
  dictationTitle.style.paddingBottom = '8px';
  dictationSection.appendChild(dictationTitle);

  // Check if this is a referral document
  const docType = (obj.Type || '').toLowerCase();
  const isReferral = docType.includes('referral');
  
  // Add Referral Type dropdown if it's a referral
  if (isReferral) {
    const refTypeRow = document.createElement('div');
    refTypeRow.className = 'attr';
    
    const refTypeKey = document.createElement('div');
    refTypeKey.className = 'key';
    refTypeKey.textContent = 'Referral Type';
    
    const refTypeSelect = document.createElement('select');
    const refTypeOpts = ['', 'Type A', 'Type B', 'Type C'];
    refTypeOpts.forEach(opt => {
      const o = document.createElement('option');
      o.value = opt;
      o.textContent = opt || '- Select -';
      refTypeSelect.appendChild(o);
    });
    
    if (validations[key]['ReferralType'] === undefined) validations[key]['ReferralType'] = true;
    
    refTypeSelect.addEventListener('change', async () => {
      if (!corrections[key]) corrections[key] = {};
      corrections[key]['ReferralType'] = refTypeSelect.value;
      validations[key]['ReferralType'] = !!refTypeSelect.value;
      // Store the selected value for later use in action selection
      if (refTypeSelect.value) {
        corrections[key]['_referralTypeForAction'] = refTypeSelect.value;
      }
      // Update action dropdown when referral type changes
      updateActionDropdown();
    });
    
    refTypeRow.appendChild(refTypeKey);
    refTypeRow.appendChild(refTypeSelect);
    dictationSection.appendChild(refTypeRow);
  }

  for (const field of dictationInfoFields) {
    if (obj[field] !== undefined) {
      dictationSection.appendChild(createAttrRow(field, obj[field]));
    }
  }
  attributesList.appendChild(dictationSection);
  
  // Update action dropdown based on document type and referral type
  updateActionDropdown();
}

function getCurrentAttributeValue(field) {
  const key = queueKey(currentQueueId);
  if (corrections[key] && corrections[key][field] !== undefined) {
    return String(corrections[key][field]).trim();
  }

  const row = getCurrentQueueRow();
  if (!row) return '';

  const dbField = Object.entries(DB_TO_UI_FIELDS).find(([, ui]) => ui === field)?.[0];
  return String((dbField ? row[dbField] : '') || '').trim();
}

async function loadCurrentFromQueue() {
  const row = getCurrentQueueRow();
  if (!row) {
    clearRightPanel('No PDF loaded');
    return;
  }

  // Always clear patient selection when loading a new PDF
  patientIdDisplay.value = '';
  // Clear any previous inline notices when switching PDFs
  showInlineNotice('', 'info');

  // Set title with document name and date
  const docDate = formatDateToMMDD(row.ArrivalinQueue_timestamp || row.created_at);
  const titleText = (row.documentName || 'No PDF loaded') + (docDate ? ` [${docDate}]` : '');
  fileTitle.textContent = titleText;
  setActionStateForRow(row);

  const f = localPdfFilesByName[row.documentName] || null;
  if (f) {
    await renderPDF(f);
  } else {
    const uploadName = row.Pdf_scanned ? String(row.Pdf_scanned).split(/[/\\]/).pop() : '';
    if (uploadName) {
      await renderPDFFromUrl(`${API_BASE}/uploads/${encodeURIComponent(uploadName)}`);
    } else {
      pageInfo.textContent = 'PDF preview not available';
    }
  }

  if (!isUnderReview(row)) {
    attributesList.innerHTML = '';
    return;
  }

  const attrObj = mapQueueRowToAttributes(row);
  displayAttributes(row.DocumentQueue_id, attrObj, true);

  const key = queueKey(row.DocumentQueue_id);
  const patientId = corrections[key]?.patientId;
  patientIdDisplay.value = patientId ? `Selected ID: ${patientId}` : '';

  if (matchResultsContainer) {
    const table = document.getElementById('patientTable');
    if (table) table.innerHTML = '';
    matchResultsContainer.classList.add('hidden');
  }
  if (createFormContainer) {
    createFormContainer.innerHTML = '';
    createFormContainer.classList.add('hidden');
  }

  // Reset attach button when loading a new PDF
  const attachDocBtn = document.getElementById('attachDocBtn');
  if (attachDocBtn) {
    if (patientId) {
      // If this PDF already has a patient selected, show the attach button
      attachDocBtn.classList.remove('hidden');
      attachDocBtn.disabled = false;
      attachDocBtn.style.opacity = '1';
      attachDocBtn.style.cursor = 'pointer';
      attachDocBtn.textContent = '➕';
      attachDocBtn.title = 'Attach Document';
    } else {
      // Hide it if no patient is selected yet
      attachDocBtn.classList.add('hidden');
      attachDocBtn.disabled = false;
      attachDocBtn.style.opacity = '1';
      attachDocBtn.style.cursor = 'pointer';
      attachDocBtn.textContent = '➕';
      attachDocBtn.title = 'Attach Document';
    }
  }

  currentRenderQueueId = row.DocumentQueue_id;
  currentRenderSignature = buildRowSignature(row);
}

async function uploadSelectedFiles(fileList) {
  const files = Array.from(fileList || []).filter(f => f.name.toLowerCase().endsWith('.pdf'));
  if (!files.length) return;

  const form = new FormData();
  localPdfFilesByName = {};
  for (const f of files) {
    form.append('pdfs', f, f.name);
    localPdfFilesByName[f.name] = f;
  }

  const res = await fetch(`${API_BASE}/api/documents/upload-batch`, {
    method: 'POST',
    body: form
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Upload failed');
  }

  return data;
}

function splitPatientName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { fname: '', lname: '' };
  if (parts.length === 1) return { fname: parts[0], lname: '' };
  return { fname: parts.slice(0, -1).join(' '), lname: parts[parts.length - 1] };
}

async function finalizeToDocuments(patientId, actionValue) {
  const row = getCurrentQueueRow();
  if (!row || !isUnderReview(row)) return;

  const key = queueKey(row.DocumentQueue_id);
  const hasEdits = !!(edited[key] && Object.keys(edited[key]).length);

  // Clear the match results container
  if (matchResultsContainer) {
    matchResultsContainer.classList.add('hidden');
  }

  // Clear the create form container
  if (createFormContainer) {
    createFormContainer.classList.add('hidden');
  }

  // IMMEDIATE: Find and load next PDF
  const currentIndex = underReviewRows.findIndex(r => r.DocumentQueue_id === currentQueueId);
  if (currentIndex >= 0 && currentIndex + 1 < underReviewRows.length) {
    // Move to next PDF immediately
    currentQueueId = underReviewRows[currentIndex + 1].DocumentQueue_id;
    await loadCurrentFromQueue();
  } else if (underReviewRows.length > 1) {
    // If at end, go to first (already filtered to only under review)
    currentQueueId = underReviewRows[0].DocumentQueue_id;
    await loadCurrentFromQueue();
  }

  // BACKGROUND: Send API call without awaiting
  apiPost('/api/documents/transfer', {
    queue_id: row.DocumentQueue_id,
    patient_id: patientId,
    is_edited: hasEdits,
    action: actionValue || null
  }).catch(err => {
    console.error('Transfer error (background):', err);
  });

  // BACKGROUND: Refresh queues without awaiting
  refreshQueues(true).catch(err => {
    console.error('Refresh error (background):', err);
  });
}

async function matchPatientForCurrent() {
  const row = getCurrentQueueRow();
  if (!row || !isUnderReview(row)) {
    console.log('[MATCH-UI] Blocked: selected row is not Under Review', row ? row.status : 'none');
    showInlineNotice('Only Under Review items can be matched.', 'error');
    return;
  }

  const patientName = getCurrentAttributeValue('PatientName');
  const dob = normalizeDobForMatch(getCurrentAttributeValue('PatientDOB'));
  const healthCard = String(getCurrentAttributeValue('HealthCardNumber') || '').trim();

  const { lname } = splitPatientName(patientName);
  if (!healthCard && (!lname || !dob)) {
    console.log('[MATCH-UI] Blocked: insufficient fields', { healthCard, lname, dob });
    showInlineNotice('Provide HealthCardNumber, or PatientName (last name) and PatientDOB before matching.', 'error');
    return;
  }

  try {
    console.log('[MATCH-UI] Sending match request', { queueId: row.DocumentQueue_id, healthCard, lname, dob });
    const res = await fetch(`${API_BASE}/api/patient/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dob, lastName: lname, healthCardNo: healthCard })
    });

    if (!res.ok) throw new Error(`Match API failed (${res.status})`);
    const patients = await res.json();
    console.log('[MATCH-UI] Match response count:', (patients || []).length);
    showInlineMatchResults(row.DocumentQueue_id, patients || []);
  } catch (err) {
    console.error('Match error:', err);
    showInlineNotice('Error matching patient.', 'error');
  }
}

function closeResultContextMenu() {
  const existing = document.getElementById('resultContextMenu');
  if (existing) existing.remove();
}

function openResultContextMenu(x, y, queueId, patient) {
  closeResultContextMenu();
  const menu = document.createElement('div');
  menu.id = 'resultContextMenu';
  menu.style.position = 'fixed';
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  menu.style.background = '#fff';
  menu.style.border = '1px solid #000';
  menu.style.zIndex = '10000';
  menu.style.minWidth = '160px';

  const mkBtn = (label, onClick) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.display = 'block';
    b.style.width = '100%';
    b.style.border = 'none';
    b.style.padding = '8px 10px';
    b.style.textAlign = 'left';
    b.style.background = '#fff';
    b.style.cursor = 'pointer';
    b.addEventListener('click', () => {
      onClick();
      closeResultContextMenu();
    });
    menu.appendChild(b);
  };

  mkBtn('View Detail', () => showPatientDetailModal(patient.patientId));
  mkBtn('Select Patient', () => {
    setSelectedPatientId(queueId, patient.patientId);
    alert(`Selected patient ID ${patient.patientId}. Click Confirm to complete.`);
  });

  document.body.appendChild(menu);
  setTimeout(() => {
    document.addEventListener('click', closeResultContextMenu, { once: true });
  }, 0);
}

function showInlineMatchResults(queueId, arr) {
  const matchBox = document.getElementById('matchResultsContainer');
  if (!matchBox) return;

  let table = document.getElementById('patientTable');
  if (!table) {
    table = document.createElement('div');
    table.id = 'patientTable';
    table.className = 'patient-table';
    matchBox.appendChild(table);
  }

  table.innerHTML = '';
  matchBox.classList.remove('hidden');

  if (!arr.length) {
    showInlineNotice('', 'info');
    const empty = document.createElement('div');
    empty.className = 'match-empty';
    empty.textContent = 'No patient match found.';
    empty.style.padding = '8px';
    table.appendChild(empty);
    return;
  }

  showInlineNotice('', 'info');

  const summary = document.createElement('div');
  summary.className = 'match-summary';
  summary.textContent = 'Found match';
  table.appendChild(summary);

  const key = queueKey(queueId);
  const selectedId = corrections[key] ? String(corrections[key].patientId || '') : '';

  for (const p of arr) {
    const row = document.createElement('div');
    row.className = 'match-patient-row';
    row.dataset.patientId = String(p.patientId);

    const main = document.createElement('div');
    main.className = 'match-patient-main';

    const text = document.createElement('div');
    text.className = 'match-patient-text';
    text.textContent = `ID: ${p.patientId} | ${p.fname || ''} ${p.lname || ''} | DOB ${p.birthday ? new Date(p.birthday).toLocaleDateString() : ''}`;

    const tick = document.createElement('span');
    tick.className = 'match-check';
    tick.textContent = '✓';

    if (selectedId && String(p.patientId) === selectedId) {
      row.classList.add('selected');
      tick.classList.add('visible');
    }

    row.addEventListener('click', () => {
      const currentSelected = corrections[key] ? String(corrections[key].patientId || '') : '';
      const clickingSame = currentSelected && currentSelected === String(p.patientId);

      const rows = table.querySelectorAll('.match-patient-row');
      rows.forEach((r) => {
        r.classList.remove('selected');
        const check = r.querySelector('.match-check');
        if (check) check.classList.remove('visible');
      });

      if (clickingSame) {
        if (!corrections[key]) corrections[key] = {};
        corrections[key].patientId = '';
        patientIdDisplay.value = '';
      } else {
        setSelectedPatientId(queueId, p.patientId);
        row.classList.add('selected');
        tick.classList.add('visible');
      }
    });

    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showPatientDetailModal(p.patientId);
    });

    main.appendChild(text);
    main.appendChild(tick);
    row.appendChild(main);
    table.appendChild(row);
  }
}

function setSelectedPatientId(queueId, patientId) {
  const key = queueKey(queueId);
  if (!corrections[key]) corrections[key] = {};
  corrections[key].patientId = patientId;
  patientIdDisplay.value = `ID: ${patientId}`;
  
  // Show the Attach Document button
  const attachDocBtn = document.getElementById('attachDocBtn');
  if (attachDocBtn) {
    attachDocBtn.classList.remove('hidden');
    attachDocBtn.disabled = false;
  }
}

function showMatchesPopup(queueId, patients) {
  const modal = document.createElement('div');
  modal.className = 'modal';

  const content = document.createElement('div');
  content.className = 'modal-content';
  content.style.maxWidth = '1000px';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close-btn';
  closeBtn.textContent = 'X';
  closeBtn.style.position = 'absolute';
  closeBtn.style.right = '12px';
  closeBtn.style.top = '12px';
  closeBtn.style.background = 'transparent';
  closeBtn.style.border = 'none';
  closeBtn.style.cursor = 'pointer';
  closeBtn.addEventListener('click', () => modal.remove());

  const title = document.createElement('h3');
  title.textContent = `Matching Patients (${patients.length})`;

  const table = document.createElement('table');
  table.className = 'patient-table';
  table.innerHTML = '<tr><th>ID</th><th>First Name</th><th>Last Name</th><th>DOB</th><th>Health Card</th><th>Actions</th></tr>';

  let selectedPatientId = null;
  let selectedPatientName = '';

  for (const p of patients) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${p.patientId || ''}</td>
      <td>${p.fname || ''}</td>
      <td>${p.lname || ''}</td>
      <td>${p.birthday ? new Date(p.birthday).toLocaleDateString() : ''}</td>
      <td>${p.hcardNo || ''}</td>
      <td>
        <button class="btn-select">Select</button>
        <button class="btn-detail">View</button>
      </td>
    `;

    tr.querySelector('.btn-select').addEventListener('click', () => {
      selectedPatientId = p.patientId;
      selectedPatientName = `${p.fname || ''} ${p.lname || ''}`.trim();
      selectionInfo.textContent = `Selected: ${selectedPatientName} (ID: ${selectedPatientId})`;
      selectionInfo.style.display = 'block';
    });

    tr.querySelector('.btn-detail').addEventListener('click', () => showPatientDetailModal(p.patientId));
    table.appendChild(tr);
  }

  const actionPanel = document.createElement('div');
  actionPanel.className = 'modal-buttons';
  actionPanel.style.justifyContent = 'space-between';
  actionPanel.style.alignItems = 'center';
  actionPanel.style.marginTop = '12px';

  const leftSide = document.createElement('div');
  leftSide.style.display = 'flex';
  leftSide.style.alignItems = 'center';
  leftSide.style.gap = '8px';

  const selectionInfo = document.createElement('span');
  selectionInfo.className = 'page-info';
  selectionInfo.style.display = 'none';

  leftSide.appendChild(selectionInfo);

  const rightSide = document.createElement('div');
  rightSide.style.display = 'flex';
  rightSide.style.gap = '8px';

  const finalizeBtn = document.createElement('button');
  finalizeBtn.className = 'btn-primary';
  finalizeBtn.textContent = 'Confirm';
  finalizeBtn.addEventListener('click', async () => {
    if (!selectedPatientId) {
      alert('Select a patient first.');
      return;
    }

    try {
      setSelectedPatientId(queueId, selectedPatientId);
      modal.remove();
      await finalizeToDocuments(selectedPatientId, null);
    } catch (err) {
      console.error('Finalize selection failed:', err);
      alert(err.message || 'Failed to confirm document');
    }
  });

  rightSide.appendChild(finalizeBtn);

  content.appendChild(closeBtn);
  content.appendChild(title);
  content.appendChild(table);
  actionPanel.appendChild(leftSide);
  actionPanel.appendChild(rightSide);
  content.appendChild(actionPanel);
  const footer = document.createElement('div');
  footer.className = 'modal-buttons';
  const backBtn = document.createElement('button');
  backBtn.className = 'btn-secondary';
  backBtn.textContent = 'Back';
  backBtn.addEventListener('click', () => modal.remove());
  footer.appendChild(backBtn);
  content.appendChild(footer);
  modal.appendChild(content);
  document.body.appendChild(modal);
}

async function showPatientDetailModal(patientId) {
  try {
    const patient = await apiGet(`/api/patient/${patientId}`);

    const modal = document.createElement('div');
    modal.className = 'modal';

    const content = document.createElement('div');
    content.className = 'modal-content';
    content.style.maxWidth = '800px';

    const closeBtn = document.createElement('button');
    closeBtn.className = 'modal-close-btn';
    closeBtn.textContent = 'X';
    closeBtn.style.position = 'absolute';
    closeBtn.style.right = '12px';
    closeBtn.style.top = '12px';
    closeBtn.style.background = 'transparent';
    closeBtn.style.border = 'none';
    closeBtn.style.cursor = 'pointer';
    closeBtn.addEventListener('click', () => modal.remove());

    const title = document.createElement('h3');
    title.textContent = 'Patient Profile';

    const details = document.createElement('div');
    for (const [k, v] of Object.entries(patient)) {
      if (v == null || v === '') continue;
      const p = document.createElement('p');
      const val = typeof v === 'string' && k.toLowerCase().includes('date') ? toInputDateString(v) : v;
      p.innerHTML = `<strong>${k}:</strong> ${val}`;
      details.appendChild(p);
    }

    content.appendChild(closeBtn);
    content.appendChild(title);
    content.appendChild(details);
    const footer = document.createElement('div');
    footer.className = 'modal-buttons';
    const backBtn = document.createElement('button');
    backBtn.className = 'btn-secondary';
    backBtn.textContent = 'Back';
    backBtn.addEventListener('click', () => modal.remove());
    footer.appendChild(backBtn);
    content.appendChild(footer);
    modal.appendChild(content);
    document.body.appendChild(modal);
  } catch (err) {
    console.error('Patient details error:', err);
    alert('Error loading patient details');
  }
}

function showCreatePatientForm(queueId) {
  const key = queueKey(queueId);
  // Search in all arrays, not just allQueueRows
  const row = [...allQueueRows, ...underReviewRows, ...finishedRows].find(r => r.DocumentQueue_id === queueId);
  if (!row) {
    return;
  }

  const attrs = mapQueueRowToAttributes(row);
  const sourceName = corrections[key]?.PatientName || attrs.PatientName;
  const split = splitPatientName(sourceName);

  const formData = {
    fname: split.fname,
    lname: split.lname,
    birthday: corrections[key]?.PatientDOB || attrs.PatientDOB,
    sex: corrections[key]?.Gender || attrs.Gender,
    hcardNo: corrections[key]?.HealthCardNumber || attrs.HealthCardNumber,
    type: corrections[key]?.Type || attrs.Type,
    updateDate: corrections[key]?.ReportDate || attrs.ReportDate,
    address: corrections[key]?.PatientAddress || attrs.PatientAddress
  };

  const labels = {
    fname: 'First / Middle Name',
    lname: 'Last Name',
    birthday: 'Date of Birth',
    sex: 'Sex',
    hcardNo: 'Health Card Number',
    type: 'Document Type',
    updateDate: 'Report Date',
    address: 'Address'
  };

  const modal = document.createElement('div');
  modal.className = 'modal';

  const content = document.createElement('div');
  content.className = 'modal-content';
  content.style.maxWidth = '760px';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close-btn';
  closeBtn.textContent = 'X';
  closeBtn.style.position = 'absolute';
  closeBtn.style.right = '12px';
  closeBtn.style.top = '12px';
  closeBtn.style.background = 'transparent';
  closeBtn.style.border = 'none';
  closeBtn.style.cursor = 'pointer';
  closeBtn.addEventListener('click', () => modal.remove());

  const title = document.createElement('h3');
  title.textContent = 'Create New Patient';

  const form = document.createElement('form');
  form.className = 'create-patient-form';

  for (const [name, value] of Object.entries(formData)) {
    const label = document.createElement('label');
    if (name === 'address') label.classList.add('full-width');
    label.textContent = labels[name] || name;

    const input = document.createElement('input');
    input.name = name;
    input.value = value || '';

    if (name === 'birthday' || name === 'updateDate') {
      input.placeholder = 'YYYY-MM-DD';
      input.value = toInputDateString(value);
    }

    label.appendChild(input);
    form.appendChild(label);
  }

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'btn-primary full-width';
  submitBtn.textContent = 'Create Patient';
  form.appendChild(submitBtn);

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn-secondary full-width';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => modal.remove());
  form.appendChild(cancelBtn);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {};
    for (const el of form.elements) {
      if (el.name) payload[el.name] = el.value;
    }

    try {
      const created = await apiPost('/api/patient/create', payload);
      const patientId = created.patientId;
      if (!patientId) throw new Error('No patient ID returned');

      // Auto-select and match the created patient
      setSelectedPatientId(queueId, patientId);
      modal.remove();
      
      // Hide the match results container
      if (matchResultsContainer) {
        matchResultsContainer.classList.add('hidden');
      }
      
      await refreshQueues(true);
      
      // Show success message
      showInlineNotice(`Patient created with ID ${patientId} - ready to attach document`, 'info');
    } catch (err) {
      console.error('Create patient error:', err);
      alert('Error creating patient: ' + err.message);
    }
  });

  content.appendChild(closeBtn);
  content.appendChild(title);
  content.appendChild(form);
  modal.appendChild(content);
  document.body.appendChild(modal);
}

function generateAccuracyText(valids) {
  const lines = [];
  lines.push('Validation accuracy per queue item');
  let totalAttrs = 0;
  let totalValid = 0;

  const ids = Object.keys(valids).sort((a, b) => Number(a) - Number(b));
  for (const id of ids) {
    const attrs = valids[id] || {};
    const keys = Object.keys(attrs);
    const count = keys.length;
    const validCount = keys.reduce((sum, k) => sum + (attrs[k] ? 1 : 0), 0);
    const pct = count ? Math.round((validCount / count) * 10000) / 100 : 0;
    lines.push(`Queue ${id}: ${validCount}/${count} (${pct}%)`);
    totalAttrs += count;
    totalValid += validCount;
  }

  const overall = totalAttrs ? Math.round((totalValid / totalAttrs) * 10000) / 100 : 0;
  lines.push(`Overall: ${totalValid}/${totalAttrs} (${overall}%)`);
  return lines.join('\n');
}

async function showActionSelectionModal(row) {
  return new Promise((resolve) => {
    const docType = (row.Document_Type || '').toLowerCase();
    const isReferral = docType.includes('referral');
    const isReport = docType.includes('report') || docType.includes('imaging') || docType.includes('lab');
    
    // Get the referral type that was already selected in attributes
    const key = queueKey(row.DocumentQueue_id);
    const selectedReferralType = corrections[key]?.ReferralType || '';
    
    const modal = document.createElement('div');
    modal.className = 'modal';
    
    const content = document.createElement('div');
    content.className = 'modal-content';
    content.style.maxWidth = '500px';
    
    const title = document.createElement('h3');
    title.textContent = 'Select Action';
    
    const form = document.createElement('form');
    form.style.display = 'flex';
    form.style.flexDirection = 'column';
    form.style.gap = '12px';
    
    // Action selection based on document type
    const actionLabel = document.createElement('label');
    actionLabel.style.display = 'flex';
    actionLabel.style.flexDirection = 'column';
    actionLabel.style.gap = '5px';
    actionLabel.textContent = 'Action:';
    
    const actionSelect = document.createElement('select');
    actionSelect.required = true;
    
    // Build action options based on referral type or document type
    let actionOpts = [];
    
    if (isReferral && selectedReferralType) {
      if (selectedReferralType === 'Type A') {
        actionOpts = ['schedule'];
      } else if (selectedReferralType === 'Type B' || selectedReferralType === 'Type C') {
        actionOpts = ['pretest'];
      }
    } else if (isReport) {
      actionOpts = ['accept', 'notify'];
    }
    
    if (actionOpts.length === 0) {
      actionOpts = ['accept'];
    }
    
    actionOpts.forEach(opt => {
      const o = document.createElement('option');
      o.value = opt;
      if (opt === 'schedule') o.textContent = 'Schedule Appointment';
      else if (opt === 'pretest') o.textContent = 'Order Pre-Consult Test';
      else if (opt === 'notify') o.textContent = 'Notify Physician';
      else if (opt === 'accept') o.textContent = 'Accept';
      else o.textContent = opt;
      actionSelect.appendChild(o);
    });
    
    actionLabel.appendChild(actionSelect);
    form.appendChild(actionLabel);
    
    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'btn-primary full-width';
    submitBtn.textContent = 'Confirm Action';
    form.appendChild(submitBtn);
    
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-secondary full-width';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      modal.remove();
      resolve(null);
    });
    form.appendChild(cancelBtn);
    
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const action = actionSelect.value || null;
      modal.remove();
      resolve(action);
    });
    
    content.appendChild(title);
    content.appendChild(form);
    modal.appendChild(content);
    document.body.appendChild(modal);
  });
}

if (pdfInput) {
  pdfInput.addEventListener('change', async (e) => {
    try {
      await uploadSelectedFiles(e.target.files);
      await refreshQueues(false);
    } catch (err) {
      console.error('Upload error:', err);
      alert(`Upload failed: ${err.message}`);
    } finally {
      // Allow selecting the same folder again.
      e.target.value = '';
    }
  });
}

if (pdfFilesInput) {
  pdfFilesInput.addEventListener('change', async (e) => {
    try {
      await uploadSelectedFiles(e.target.files);
      await refreshQueues(false);
    } catch (err) {
      console.error('Upload error:', err);
      alert(`Upload failed: ${err.message}`);
    } finally {
      // Allow selecting the same file(s) again.
      e.target.value = '';
    }
  });
}

// Email check button
const checkEmailBtn = document.getElementById('checkEmailBtn');
if (checkEmailBtn) {
  checkEmailBtn.addEventListener('click', async () => {
    try {
      checkEmailBtn.disabled = true;
      checkEmailBtn.textContent = '📧 Checking...';
      
      const result = await apiPost('/api/email/check-for-pdfs', {});
      showInlineNotice(result.message || 'Email check started. Checking for PDFs...', 'success');
      
      // Refresh queues after a short delay
      setTimeout(() => {
        refreshQueues(true);
      }, 2000);
      
    } catch (err) {
      console.error('Email check error:', err);
      showInlineNotice(`Email check failed: ${err.message}`, 'error');
    } finally {
      checkEmailBtn.disabled = false;
      checkEmailBtn.textContent = '📧 Check Email';
    }
  });
}

if (processQueueBtn) {
  processQueueBtn.addEventListener('click', async () => {
    try {
      await apiPost('/api/documents/process', {});
      await refreshQueues(true);
    } catch (err) {
      console.error('Queue process error:', err);
      alert('Failed to start queue processing');
    }
  });
}

if (searchPatientBtn) {
  searchPatientBtn.addEventListener('click', () => {
    matchPatientForCurrent();
  });
}

if (createPatientBtn) {
  createPatientBtn.addEventListener('click', (e) => {
    const row = getCurrentQueueRow();
    if (!row) {
      showInlineNotice('Please select a PDF first.', 'error');
      return;
    }
    showCreatePatientForm(row.DocumentQueue_id);
  });
}

function updateZoomLabel() {
  if (zoomValue) {
    zoomValue.textContent = `${Math.round(pdfZoom * 100)}%`;
  }
}

if (zoomInBtn) {
  zoomInBtn.addEventListener('click', async () => {
    pdfZoom = Math.min(3.0, pdfZoom + 0.15);
    updateZoomLabel();
    if (currentQueueId && !isEditingAttributes) await loadCurrentFromQueue();
  });
}

if (zoomOutBtn) {
  zoomOutBtn.addEventListener('click', async () => {
    pdfZoom = Math.max(0.6, pdfZoom - 0.15);
    updateZoomLabel();
    if (currentQueueId && !isEditingAttributes) await loadCurrentFromQueue();
  });
}

if (zoomResetBtn) {
  zoomResetBtn.addEventListener('click', async () => {
    pdfZoom = 1.35;
    updateZoomLabel();
    if (currentQueueId && !isEditingAttributes) await loadCurrentFromQueue();
  });
}

if (markReviewedBtn) {
  markReviewedBtn.addEventListener('click', async () => {
    const row = getCurrentQueueRow();
    if (!row || !isUnderReview(row)) {
      alert('Only Under Review items can be confirmed.');
      return;
    }

    const key = queueKey(row.DocumentQueue_id);
    const patientId = corrections[key]?.patientId || String(patientIdDisplay.value || '').replace(/\D/g, '');
    if (!patientId) {
      alert('No patient selected. Please match or create a patient first.');
      return;
    }

    const actionSelect = document.getElementById('actionSelect');
    const actionValue = actionSelect ? actionSelect.value : null;
    if (!actionValue) {
      alert('Please select an action.');
      return;
    }

    try {
      // Move to next PDF IMMEDIATELY for fast transition
      const currentIndex = underReviewRows.findIndex(r => r.DocumentQueue_id === currentQueueId);
      if (currentIndex >= 0 && currentIndex + 1 < underReviewRows.length) {
        currentQueueId = underReviewRows[currentIndex + 1].DocumentQueue_id;
        await loadCurrentFromQueue();
      } else if (underReviewRows.length > 1) {
        currentQueueId = underReviewRows[0].DocumentQueue_id;
        await loadCurrentFromQueue();
      }
      
      // Execute the transfer in background without waiting
      apiPost('/api/documents/transfer', {
        queue_id: row.DocumentQueue_id,
        patient_id: patientId,
        is_edited: !!(edited[key] && Object.keys(edited[key]).length),
        action: actionValue || null
      }).then(() => {
        // Refresh in background after transfer
        refreshQueues(true).catch(err => console.error('Refresh error:', err));
      }).catch(err => {
        console.error('Transfer error:', err);
        alert('Error finalizing document: ' + err.message);
      });
    } catch (err) {
      console.error('Navigation error:', err);
      alert(err.message || 'Failed to move to next document');
    }
  });
}

// Attach Document button
const attachDocBtn = document.getElementById('attachDocBtn');
if (attachDocBtn) {
  attachDocBtn.addEventListener('click', async () => {
    const row = getCurrentQueueRow();
    if (!row) {
      alert('No PDF loaded');
      return;
    }
    
    const key = queueKey(row.DocumentQueue_id);
    const patientId = corrections[key]?.patientId || String(patientIdDisplay.value || '').replace(/\D/g, '');
    if (!patientId) {
      alert('No patient selected');
      return;
    }
    
    try {
      // Immediately grey out the button
      attachDocBtn.disabled = true;
      attachDocBtn.style.opacity = '0.5';
      attachDocBtn.style.cursor = 'not-allowed';
      attachDocBtn.textContent = '⏳';
      attachDocBtn.title = 'Attaching...';
      
      // Just attach to patient profile (insert into tblDocuments only, don't change queue)
      await apiPost('/api/documents/attach-only', {
        queue_id: row.DocumentQueue_id,
        patient_id: patientId,
        is_edited: !!(edited[key] && Object.keys(edited[key]).length)
      });
      
      // Store patientId in corrections so updateActionDropdown can find it
      if (!corrections[key]) corrections[key] = {};
      corrections[key].patientId = patientId;
      
      attachDocBtn.textContent = '✓';
      attachDocBtn.title = 'Document Attached';
      // Clear patient selection after attaching
      patientIdDisplay.value = '';
      
      // Update dropdown after storing patientId
      updateActionDropdown();
      
      // Refresh queues in background
      await refreshQueues(true);
    } catch (err) {
      console.error('Attach error:', err);
      attachDocBtn.disabled = false;
      attachDocBtn.style.opacity = '1';
      attachDocBtn.style.cursor = 'pointer';
      attachDocBtn.textContent = '➕';
      attachDocBtn.title = 'Attach Document';
      alert(err.message || 'Failed to attach document');
    }
  });
}

if (downloadBtn) {
  downloadBtn.addEventListener('click', () => {
    const payload = { validations, corrections, edited };

    const jsonBlob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const jsonUrl = URL.createObjectURL(jsonBlob);
    const a = document.createElement('a');
    a.href = jsonUrl;
    a.download = 'validation_results.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(jsonUrl);

    const txtBlob = new Blob([generateAccuracyText(validations)], { type: 'text/plain' });
    const txtUrl = URL.createObjectURL(txtBlob);
    const b = document.createElement('a');
    b.href = txtUrl;
    b.download = 'validation_accuracy.txt';
    document.body.appendChild(b);
    b.click();
    b.remove();
    URL.revokeObjectURL(txtUrl);
  });
}

window.addEventListener('resize', () => {
  if (currentQueueId && !isEditingAttributes) {
    loadCurrentFromQueue();
  }
});

// Toggle section collapse/expand
function toggleSection(sectionName) {
  const section = document.querySelector(`[data-section="${sectionName}"]`);
  if (!section) return;
  
  const list = section.querySelector('.queue-list');
  if (!list) return;
  
  const isCollapsed = section.classList.contains('collapsed');
  
  if (isCollapsed) {
    // Expand
    section.classList.remove('collapsed');
    list.style.display = 'flex';
    localStorage.setItem(`section-collapsed-${sectionName}`, 'false');
  } else {
    // Collapse
    section.classList.add('collapsed');
    list.style.display = 'none';
    localStorage.setItem(`section-collapsed-${sectionName}`, 'true');
  }
}

// Initialize collapsible sections
function initializeCollapsibleSections() {
  const queuePanel = document.getElementById('queuePanel');
  if (!queuePanel) return;
  
  // Initialize collapsed states from localStorage
  const sections = queuePanel.querySelectorAll('[data-section]');
  sections.forEach(section => {
    const sectionName = section.getAttribute('data-section');
    const list = section.querySelector('.queue-list');
    if (!list) return;
    
    const isCollapsed = localStorage.getItem(`section-collapsed-${sectionName}`) === 'true';
    if (isCollapsed) {
      section.classList.add('collapsed');
      list.style.display = 'none';
    } else {
      section.classList.remove('collapsed');
      list.style.display = 'flex';
    }
  });
}

(async () => {
  try {
    updateZoomLabel();
    initializeCollapsibleSections();
    await refreshQueues(false);
    if (!pollIntervalId) {
      pollIntervalId = setInterval(() => {
        refreshQueues(true).catch((err) => console.error('Polling error:', err));
      }, 5000);
    }
  } catch (err) {
    console.error('Initial load error:', err);
  }
})();
