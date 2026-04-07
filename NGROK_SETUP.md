# Using ngrok with Your Application

## What is ngrok?

ngrok creates a secure public URL that tunnels to your local server. This is perfect for:
- Testing the application from other devices
- Remote access without deployment
- Testing with external services
- Quick testing without full deployment

## Installation

### 1. Download ngrok
- Go to https://ngrok.com/download
- Download the version for Windows
- Extract it to a folder (e.g., `C:\ngrok`)

### 2. Sign up for free account (optional but recommended)
- Go to https://ngrok.com
- Create a free account
- Get your auth token from the dashboard

### 3. Authenticate ngrok (optional)
```powershell
ngrok authtoken YOUR_AUTH_TOKEN_HERE
```

## Running the Application with ngrok

### Step 1: Start the Backend Server

In PowerShell, navigate to your project folder and run:

```powershell
cd C:\React2
node server.js
```

Backend will be available at: `http://localhost:3001`

### Step 2: Create ngrok Tunnel for Backend (in new PowerShell window)

```powershell
cd C:\ngrok
.\ngrok http 3001
```

You'll see output like:
```
ngrok by @inconshreveable (Addr: 0.0.0.0:4040)
Forwarding    https://abc123.ngrok.io -> http://localhost:3001
```

**Copy the ngrok URL** (e.g., `https://abc123.ngrok.io`) - you'll need this.

### Step 3: Start the Frontend Server (in another PowerShell window)

```powershell
cd C:\React2
python -m http.server 8000
```

Frontend will be available at: `http://localhost:8000`

### Step 4: Access the Application with ngrok Backend

Open your browser and go to one of these:

**Option A: Direct (recommended)** - Open the ngrok URL with query parameter:
```
http://localhost:8000/index.html?apiBase=https://abc123.ngrok.io
```

**Option B: Use browser console** - Go to `http://localhost:8000`, then in DevTools console:
```javascript
localStorage.setItem('apiBase', 'https://abc123.ngrok.io');
location.reload();
```

### Step 5: Verify it's working

Open DevTools (F12) → Network tab → Make an API call → Check that requests go to your ngrok URL

You should see requests to:
```
https://abc123.ngrok.io/api/...
```

## Common ngrok URLs

Each time you restart ngrok, you get a NEW URL. Examples:
- `https://abc123.ngrok.io` (httpS - more secure)
- `https://abc456.ngrok.io`
- `https://myapp.ngrok.io` (if you paid for a custom domain)

## Advanced Options

### Access Same ngrok Tunnel from Other Devices

Once your ngrok tunnel is running (e.g., `https://abc123.ngrok.io`):

**From another computer:**
1. Start frontend normally: `python -m http.server 8000`
2. Edit app.js to use ngrok backend:
```javascript
const API_BASE = 'https://abc123.ngrok.io';
```

OR use query parameter:
```
http://localhost:8000/index.html?apiBase=https://abc123.ngrok.io
```

### Keep Same ngrok URL (Pro)

If you have a ngrok paid account:
1. Reserve a static domain on ngrok dashboard
2. Use it in your code instead of the temporary one

### Expose Frontend with ngrok Too

To share the entire application with someone:

```powershell
.\ngrok http 8000
```

Then share the ngrok URL (e.g., `https://frontend123.ngrok.io`) with others.

## Troubleshooting

### "Connection refused" or CORS errors

- Check if backend server is running on port 3001: `node server.js`
- Check if ngrok tunnel is active (window open and showing the forwarding URL)
- Verify the ngrok URL in your address bar matches the one shown in ngrok console

### API calls still going to localhost

- Clear browser cache: Ctrl+Shift+Delete
- Clear localStorage: F12 → Console → `localStorage.clear()`
- Reload page
- Add the `?apiBase=` query parameter explicitly

### ngrok tunnel keeps disconnecting

- ngrok free plan disconnects after 2 hours inactivity
- Upgrade to paid plan for 24/7 tunnels
- Or restart ngrok: close and run `.\ngrok http 3001` again

### "ERR_NGROK_FAILED_TO_CONNECT_TO_BACKEND"

Your backend isn't running or isn't on port 3001. Start the server first:
```powershell
node server.js
```

## Configuration Methods (Priority Order)

The app tries these in order:

1. **Query Parameter** (highest priority):
   ```
   http://localhost:8000?apiBase=https://abc123.ngrok.io
   ```

2. **Global Variable** (set before app.js loads):
   ```javascript
   window.API_BASE_URL = 'https://abc123.ngrok.io';
   ```

3. **localStorage** (survives page reload):
   ```javascript
   localStorage.setItem('apiBase', 'https://abc123.ngrok.io');
   ```

4. **Default** (lowest priority):
   ```
   http://localhost:3001
   ```

## Complete Workflow Example

Terminal 1 - Backend:
```powershell
cd C:\React2
node server.js
```

Terminal 2 - ngrok:
```powershell
cd C:\ngrok
.\ngrok http 3001
# See: Forwarding https://abc123.ngrok.io -> http://localhost:3001
```

Terminal 3 - Frontend:
```powershell
cd C:\React2
python -m http.server 8000
```

Browser:
```
http://localhost:8000/index.html?apiBase=https://abc123.ngrok.io
```

## Testing Remote Access

To test from your phone/tablet on same WiFi:

1. Find your computer's IP: Open PowerShell
   ```powershell
   ipconfig
   ```
   Look for "IPv4 Address" (usually 192.168.x.x)

2. From phone, visit:
   ```
   http://192.168.x.x:8000/index.html?apiBase=https://abc123.ngrok.io
   ```

**Note:** This only works if all devices are on same WiFi network. For true remote access, use the ngrok URL for everything.

## CORS Configuration

The backend now automatically accepts:
- ✅ localhost (all ports)
- ✅ ngrok URLs (.ngrok.io, .ngrok-free.app, .ngrok.app)
- ✅ Vercel URLs (.vercel.app)
- ✅ Custom domains (in ALLOWED_ORIGINS env var)

No additional CORS configuration needed!

## Useful Commands

```powershell
# Check if port 3001 is in use
netstat -ano | findstr :3001

# Kill process on port 3001
taskkill /F /PID <PID_NUMBER>

# Kill all node processes
taskkill /F /IM node.exe

# Clear all browser cache
# Press Ctrl+Shift+Delete in browser
```

## Next Steps

After testing with ngrok:
- Deploy to Vercel (frontend) and VM (backend) for permanent solution
- See DEPLOYMENT_GUIDE.md for complete production setup
