# PDF Referral System

A production-ready Node.js/Express application for managing medical PDF documents with email integration, document extraction, and queue processing.

## Project Structure

```
src/
├── config/           # Configuration files
│   ├── environment.js   # Environment variables
│   └── database.js      # Database connection pool
├── services/         # Business logic services
│   ├── email.service.js      # Gmail IMAP integration
│   ├── queue.service.js      # Document queue processing
│   └── extraction.service.js # Python extraction orchestration
├── models/          # Database access layer
│   ├── queue.model.js    # Queue database operations
│   ├── auth.model.js     # Authentication operations
│   └── patient.model.js  # Patient lookup and creation
├── routes/          # API endpoints
│   ├── auth.routes.js     # /api/auth - authentication
│   ├── documents.routes.js # /api/documents - uploads & queue
│   ├── email.routes.js    # /api/email - email management
│   └── patient.routes.js  # /api/patient - patient lookup
├── middleware/      # Express middleware
│   └── errorHandler.js # Error handling & logging
└── utils/          # Utility functions
    └── helpers.js   # Common utilities

public/            # Frontend static files
├── index.html
├── login.html
├── app.js
└── style.css

server.js          # Main application entry point
package.json       # Dependencies
.env              # Environment variables (not committed)
.gitignore        # Git ignore rules
```

## Setup & Installation

### Prerequisites
- Node.js 14+ and npm
- Python 3.8+ with virtual environment
- SQL Server (Express or higher)
- Gmail account with 2FA and App Password
- Git

### 1. Install Dependencies

```bash
# Install Node packages
npm install

# Create and activate Python virtual environment
python -m venv .venv

# On Windows:
.venv\Scripts\activate
# On Linux/Mac:
source .venv/bin/activate

# Install Python dependencies
pip install -r requirements.txt
```

### 2. Configure Environment

Copy `.env.example` to `.env` and update with your values:

```bash
cp .env.example .env
```

Configure in `.env`:
- Database connection (SQL_UID, SQL_PWD, SQL_SERVER, SQL_DATABASE)
- Email (EMAIL_ADDRESS, EMAIL_PASSWORD)
- FTP settings (for completed PDFs)
- Ports and paths

### 3. Database Setup

Ensure your SQL Server database `Alembico` has the required tables:
- `tblDocumentInQueue`
- `tblStaff`
- `tblPatients`

### 4. Gmail Setup (Required for Email)

1. Enable 2-Factor Authentication on Gmail
2. Generate App Password at: https://myaccount.google.com/apppasswords
3. Use the generated password in `.env` as `EMAIL_PASSWORD`

## Running

### Development

```bash
npm start
```

Server will listen on `http://localhost:3001`

### Production

```bash
NODE_ENV=production npm start
```

## API Endpoints

### Authentication
- `POST /api/auth/login` - Staff login
- `GET /api/auth/verify/:token` - Token verification

### Documents
- `POST /api/documents/upload-batch` - Upload and queue PDFs
- `GET /api/documents/status` - Queue status summary
- `GET /api/documents/queue/all` - Get all queue items
- `GET /api/documents/queue/ready` - Get completed/reviewed items
- `POST /api/documents/process` - Trigger manual queue processing

### Email
- `POST /api/email/check` - Manual email check
- `GET /api/email/status` - Email service status

### Patients
- `POST /api/patient/match` - Find patient by DOB, name, or health card
- `POST /api/patient/create` - Create new patient record

### Health
- `GET /api/health` - Server health check

## Services

### Email Service
- **Initial Check**: Retrieves all emails from today on startup
- **Periodic Check**: Runs every 20 seconds to detect new emails
- **Deduplication**: Tracks processed email UIDs to prevent re-processing
- **PDF Extraction**: Base64 decodes and saves PDFs from email attachments

### Queue Service
- **Auto-polling**: Checks every 10 seconds for queued items
- **Processing**: Runs Python extraction service on PDFs
- **Status Update**: Updates database with extracted data
- **Error Handling**: Marks failed items for review

### Extraction Service
- Uses Python venv for AI extraction
- Executes `extraction_service_new.py`
- Parses JSON output from extraction
- Updates queue with extracted metadata

## Clean Up Unused Files

The following files should be removed before deployment:

```bash
# Remove test files
rm -f test_email*.js

# Remove old Python files
rm -f AIReferral.py AIReport.py EMAIL_SETUP.md sql.txt

# Remove backups (keep for safety, but don't commit)
rm -f server.js.backup
```

## Deployment Checklist

- [ ] Update `.env` with production values
- [ ] Verify database connection
- [ ] Test Gmail app password
- [ ] Run `npm install --production`
- [ ] Verify Python venv is set up
- [ ] Check upload/completed directories are writable
- [ ] Test API endpoints
- [ ] Configure PM2 or systemd for auto-restart
- [ ] Set up monitoring/logging

## Notes

- Database pool is created on-demand and cached
- Email worker starts automatically on server startup
- Queue worker auto-polls every 10 seconds
- All timestamps use server timezone
- Extraction results archived to FTP (if configured)

## License

Proprietary - Alembico Medical Systems
