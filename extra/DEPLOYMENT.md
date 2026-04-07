# Deployment Guide

## Project Structure Overview

The application has been refactored into a clean, modular architecture:

```
Project Root
├── public/                 # Frontend files (served statically)
│   ├── index.html
│   ├── login.html
│   ├── app.js             # Frontend JavaScript
│   └── style.css
│
├── src/                   # Backend source code
│   ├── config/           # Configuration layer
│   │   ├── environment.js   # Centralized env config
│   │   └── database.js      # DB connection pool
│   │
│   ├── models/           # Data access layer  
│   │   ├── queue.model.js     # Queue database operations
│   │   ├── auth.model.js      # Auth operations
│   │   └── patient.model.js   # Patient lookup/creation
│   │
│   ├── services/         # Business logic
│   │   ├── email.service.js      # Gmail IMAP & PDF download
│   │   ├── queue.service.js      # Document queue orchestration
│   │   └── extraction.service.js # Python text extraction
│   │
│   ├── routes/           # API endpoints
│   │   ├── auth.routes.js     # /api/auth
│   │   ├── documents.routes.js # /api/documents
│   │   ├── email.routes.js    # /api/email
│   │   └── patient.routes.js  # /api/patient
│   │
│   ├── middleware/       # Express middleware
│   │   └── errorHandler.js    # Error handling & logging
│   │
│   └── utils/           # Utilities
│       └── helpers.js   # Shared functions
│
├── uploads/              # PDF uploads (auto-generated)
├── completed/            # Processed PDFs (auto-generated)
│
├── server.js            # Main entry point (minimal, clean)
├── package.json         # Dependencies
├── .env                 # Environment variables (NOT committed)
├── .env.example         # Template for .env
├── .gitignore          # Git excludes
└── README.md           # Documentation
```

## What Changed

### Before (Monolithic)
- Single 1500+ line `server.js`
- All logic mixed together
- Hard to test individual components
- Difficult to maintain

### After (Modular)
- **server.js** - 80 lines, only routing & startup
- **Services** - Isolated email, queue, extraction logic
- **Models** - Database access separated from business logic
- **Routes** - Clean API endpoint definitions
- **Config** - Centralized environment & database setup
- **Middleware** - Reusable error handling

## Performance Benefits

1. **Maintainability** - Find code by feature, not by scrolling
2. **Testability** - Test each service/model independently
3. **Scalability** - Easy to add new endpoints or services
4. **Clarity** - Self-documenting directory structure
5. **Reusability** - Services can be used by multiple routes

## Files Removed/Archived

These files are no longer needed (kept in backup):
- `AIReferral.py` - Unused AI module
- `AIReport.py` - Unused AI module
- `EMAIL_SETUP.md` - Setup documented in README
- `sql.txt` - SQL noted elsewhere
- `test_email*.js` - Test files (consolidate if needed)
- `downloads/` directory - Unused
- `downloaded_pdfs/` directory - Unused
- Original monolithic server - `server.js.backup`

## Deployment Steps

### 1. Verify Structure
```bash
npm install  # Installs with production flag if NODE_ENV=production
```

### 2. Configure
```bash
cp .env.example .env
# Edit .env with production values
```

### 3. Test Locally
```bash
npm start
curl http://localhost:3001/api/health
```

### 4. Deploy
```bash
NODE_ENV=production npm start
# Or use PM2:
pm2 start server.js --name "referral-system"
```

### 5. Verify APIs
```bash
# Health check
curl http://localhost:3001/api/health

# Check email status
curl http://localhost:3001/api/email/status

# Check document status
curl http://localhost:3001/api/documents/status
```

## Logging

Services log their activity with prefixes:
- `[SERVER]` - Server startup/shutdown
- `[DB]` - Database connection
- `[QUEUE]` - Queue processing
- `[EMAIL]` - Email checking & download
- `[EXTRACT]` - PDF extraction
- `[AUTH]` - Authentication
- `[MATCH]` - Patient matching
- `[ERROR]` - Errors

Monitor with:
```bash
npm start | grep -E "\[ERROR\]|\[FAILED\]"
```

## Production Considerations

1. **Environment Variables** - Keep `.env` on server, never commit
2. **Database** - Use connection pooling (already done)
3. **PM2** - Use for process management & auto-restart
4. **Logging** - Send to centralized logging service
5. **Monitoring** - Set up uptime monitoring
6. **Backup** - Backup uploaded PDFs regularly
7. **Updates** - Test updates in staging first

## Performance Tuning

Current settings (in `src/config/environment.js`):
- Queue polling: 10 seconds
- Email periodic check: 20 seconds
- Database pool: Auto-created on demand

These can be adjusted based on load in production.

## Security Notes

1. **Passwords** - Never commit .env, use secrets manager
2. **SQL Injection** - Using parameterized queries throughout
3. **CORS** - Enabled, restrict origins in production
4. **Validation** - Input validation needed in routes (TODO)
5. **Rate Limiting** - Consider adding in production (TODO)

## Troubleshooting

**Database connection fails**
- Verify SQL Server is running
- Check .env credentials
- Verify firewall allows connection

**Email not detecting PDFs**
- Verify Gmail app password is correct
- Check 2FA is enabled on account
- Run `/api/email/check` manually

**Queue not processing**
- Check uploads directory exists and is writable
- Verify Python venv is activated
- Check extraction_service_new.py is in root

**Port already in use**
- Change PORT in .env
- Or kill process: `lsof -ti:3001 | xargs kill -9`
