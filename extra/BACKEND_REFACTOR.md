# Backend Refactoring Guide

## Current Structure
The main backend logic is currently in a single `server.js` file (~1400 lines).

## Recommended Structure (for scaling)

```
src/
├── config/
│   ├── database.js          # Database connection
│   ├── email.js             # Email configuration
│   ├── ftp.js               # FTP configuration
│   └── constants.js         # App constants
├── db/
│   ├── migrations/          # Database migrations
│   ├── queries.js           # SQL queries
│   └── schema.sql           # Database schema
├── services/
│   ├── AuthService.js       # Authentication
│   ├── QueueService.js      # Queue management
│   ├── EmailService.js      # Email polling
│   ├── PatientService.js    # Patient operations
│   ├── DocumentService.js   # Document operations
│   └── ExtractionService.js # PDF extraction
├── routes/
│   ├── auth.js              # Auth endpoints
│   ├── documents.js         # Document endpoints
│   ├── queue.js             # Queue endpoints
│   ├── patients.js          # Patient endpoints
│   └── email.js             # Email endpoints
├── middleware/
│   ├── auth.js              # Authentication middleware
│   └── errorHandler.js      # Error handling
├── utils/
│   ├── logger.js            # Logging utility
│   ├── helpers.js           # General helpers
│   └── validators.js        # Input validation
└── index.js                 # Entry point (replaces server.js)
```

## Refactoring Steps (When Needed)

### Phase 1: Extract Services
1. Create `src/services/DatabaseService.js` - handles all DB operations
2. Create `src/services/EmailService.js` - handles email polling
3. Create `src/services/QueueService.js` - handles queue operations

### Phase 2: Extract Routes
1. Create `src/routes/auth.js` - all auth endpoints
2. Create `src/routes/documents.js` - PDF operations
3. Create `src/routes/queue.js` - queue management

### Phase 3: Add Configuration
1. Create `src/config/database.js` - DB connection pool
2. Create `src/config/email.js` - Email settings
3. Create `src/utils/logger.js` - Structured logging

### Phase 4: Main Entry Point
1. Create `src/index.js` with simplified app setup
2. Import all services and routes
3. Keep current server.js as fallback

## Benefits of Refactoring
- Easier testing (mock individual services)
- Better code organization
- Fewer merge conflicts
- Reusable services
- Clear separation of concerns

## For Now (MVP)
Current single-file architecture is acceptable for:
- Small teams
- Rapid development
- Fewer than 3 backend developers
- If all logic stays in server.js

Move to modular architecture when:
- Adding more features
- Team grows
- Tests become essential
- Code file exceeds 2000 lines
