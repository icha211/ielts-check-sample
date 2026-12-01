# 🚀 Getting Your Cloudflare R2 Audio Upload Working

## Summary of Issues & Fixes

You have two main problems preventing audio upload:

### ❌ **Problem 1: API Gateway Server Not Running**
Your browser tries to connect to `http://localhost:8000/api/developer/upload-url`, but there's no server listening on that port.

**Error in Console:**
```
net::ERR_CONNECTION_REFUSED at http://127.0.0.1:8000/api/developer/upload-url
```

### ❌ **Problem 2: Missing JavaScript Method**
The code calls `toeflStorage.upsertSetRecordWithType()` but this method wasn't defined.

**Error in Console:**
```
TypeError: toeflStorage.upsertSetRecordWithType is not a function
```

---

## ✅ Fixes Applied

### ✅ Fix #1: Added Missing Method
**File:** `toefl-sample/toefl-storage-sync.js`
- Added `upsertSetRecordWithType(record, testType)` method that saves set metadata with test type

### ✅ Fix #2: Updated Cache Busters
**All HTML files in `toefl-sample/`:**
- Updated script version from `v=20260729d` → `v=20260729e`
- This forces browsers to load the latest code (no stale cache)

---

## 🔧 Next Steps: Start the FastAPI Gateway

### **Step 1: Open Command Prompt and Start the Server**

```bash
cd C:\Users\icha\ielts-check-sample
start-api-gateway.bat
```

This will:
1. ✅ Install required Python packages (fastapi, uvicorn, boto3, etc.)
2. ✅ Start the FastAPI server on `http://127.0.0.1:8000`
3. ✅ Load R2 credentials from `.env`

**Expected Output:**
```
Starting API Gateway server on http://localhost:8000...
...
INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)
```

Leave this terminal open while testing.

---

### **Step 2: Serve Your HTML from a Local Web Server (Not file://)**

**Issue:** Your HTML is loaded as `file:///C:/Users/icha/...` which sets `origin = 'null'`. Browsers block CORS requests from `null` origin.

**Solution:** Use Python's built-in HTTP server:

```bash
# Open NEW command prompt, go to toefl-sample directory
cd C:\Users\icha\ielts-check-sample\toefl-sample

# Start a simple HTTP server on port 8001
python -m http.server 8001
```

**Expected Output:**
```
Serving HTTP on 0.0.0.0 port 8001 (http://0.0.0.0:8001/) ...
```

---

### **Step 3: Test Audio Upload**

1. **Open browser** → `http://localhost:8001/section%201.html?mode=dev` (note the URL changes from `file://` to `http://`)
2. **Click "Upload Audio"** (file input)
3. **Select MP3 or WAV file**
4. **Check browser console** for success:

```
✅ Successful Upload:
- Should see: "Cloud sync succeeded"
- File appears in Cloudflare R2 bucket `toefl-test-assets`
- Audio can play from other devices

❌ If Still Failing:
- Run diagnostic in console:
window.toeflStorage.getApiGatewayDebugInfo()
  → Shows which gateway URL was tried
window.toeflStorage.getLastStorageError()
  → Shows exact error message
```

---

## 📋 Troubleshooting Checklist

### Developer login required for folder creation and uploads

Use **Sign in as developer** in the listening editor's Cloudflare folder panel.
Sign in with the verified developer account using Google or email/password on the
same website origin, then return to the still-open editor and retry. The editor
can restore an existing Firebase login; anonymous and ordinary accounts cannot
create folders or upload audio.

The `ensureDeveloperRole` callable grants the role only to the verified developer
account and is deployed in `asia-southeast1`. When deploying this authentication
fix, deploy that callable as well as the frontend:

```powershell
firebase deploy --only functions:ensureDeveloperRole
```

GitHub Pages updates through the Pages workflow after the frontend changes reach
`main`. For Firebase Hosting, deploy hosting separately. Refresh the editor after
the updated frontend is deployed.

| Issue | Solution |
|-------|----------|
| `ERR_CONNECTION_REFUSED` on port 8000 | Run `start-api-gateway.bat` and keep it open |
| CORS error on R2 bucket | Serve HTML from `http://localhost:8001` NOT `file://` |
| `upsertSetRecordWithType is not a function` | Cache updated to `v=20260729e` - hard refresh browser (Ctrl+Shift+R) |
| R2 bucket still empty after upload | Check gateway server logs for presigned URL errors |
| Audio plays but doesn't sync to other devices | Check browser console: `window.toeflStorage.getLastStorageError()` |

---

## 🔐 Cloudflare R2 Credentials

Your `.env` is already configured:
```
R2_ACCOUNT_ID="3b625308535ff3275dac34f5392e8822"
R2_BUCKET_NAME="toefl-test-assets"
R2_ACCESS_KEY_ID="REPLACE_WITH_ROTATED_CREDENTIAL"
R2_SECRET_ACCESS_KEY="REPLACE_WITH_ROTATED_CREDENTIAL"
```

✅ These are loaded automatically by the FastAPI gateway server.

---

## 🎯 Expected Upload Flow

```
1. User selects audio file from HTML input
   ↓
2. Browser calls window.toeflStorage.saveAudioViaGateway()
   ↓
3. Fetches presigned URL from http://localhost:8000/api/developer/upload-url
   ↓
4. Directly uploads to Cloudflare R2 bucket using presigned URL
   ↓
5. Stores metadata in local storage + Firebase RTDB
   ↓
6. Audio is now accessible globally via Cloudflare CDN
   ↓
7. On playback, fetches signed URL from gateway to access audio securely
```

---

## 📞 Need Help?

**If something still doesn't work:**

1. **Check gateway console** (where you ran `start-api-gateway.bat`):
   - Should show: `POST /api/developer/upload-url` requests
   - Look for errors like "R2 credentials invalid" or "bucket not found"

2. **Check browser console** (F12):
   - Run: `window.toeflStorage.getApiGatewayDebugInfo()`
   - Shows which gateway URLs are being tried
   - Run: `window.toeflStorage.getLastStorageError()` 
   - Shows the actual error from the last upload attempt

3. **Hard refresh** the browser page (Ctrl+Shift+R) to ensure latest code is loaded

---

## ✨ Summary

| Component | Status |
|-----------|--------|
| FastAPI gateway setup | ✅ Ready (`start-api-gateway.bat`) |
| R2 credentials | ✅ Configured in `.env` |
| Upload logic in JS | ✅ Fixed (new `upsertSetRecordWithType()` method) |
| Cache busters | ✅ Updated (`v=20260729e`) |
| Next: Start servers | ⏳ **YOUR TURN** |

---

**👉 Next Command:**
```bash
cd C:\Users\icha\ielts-check-sample
start-api-gateway.bat
```

Then in another terminal:
```bash
cd C:\Users\icha\ielts-check-sample\toefl-sample
python -m http.server 8001
```

Then open `http://localhost:8001/section%201.html?mode=dev` and test upload! 🚀

---

## Public deployment setup

If you want the app to work from a public URL instead of localhost:

1. Deploy the frontend to **Vercel**
2. Deploy the FastAPI gateway to a public host such as **Cloud Run**
3. Set these gateway environment variables:
   - `TOEFL_API_GATEWAY_URL` on Vercel
   - `IELTS_API_CORS_ORIGINS` on the gateway, for example:
     - `https://your-project.vercel.app`
     - `https://your-custom-domain.com`
4. The frontend will read `/api/runtime-config` on Vercel and use that public gateway URL automatically

That keeps developer mode working locally while making the public site reachable from any browser.

---

## Cloud Run deploy command

Revoke the previously exposed R2 credential in Cloudflare before deploying.
Removing it from source does not invalidate the credential or remove Git history.
Store the rotated key ID and secret in Secret Manager as `r2-access-key-id` and
`r2-secret-access-key`. Grant the Cloud Run service account access to those secrets
and Firebase Authentication read access for token revocation checks.

Run this from the repo root after logging in with `gcloud auth login` and selecting your project.
Replace the non-secret account, bucket and public URL placeholders:

```powershell
gcloud run deploy ielts-api-gateway `
  --source apps\api-gateway `
  --region asia-southeast1 `
  --allow-unauthenticated `
  --update-env-vars "FIREBASE_PROJECT_ID=quickcheck-25590,IELTS_API_DEBUG=false,IELTS_API_CORS_ORIGINS=https://icha211.github.io,R2_ACCOUNT_ID=YOUR_R2_ACCOUNT_ID,R2_BUCKET_NAME=YOUR_BUCKET,R2_PUBLIC_BASE_URL=https://YOUR-R2-PUBLIC-BASE" `
  --update-secrets "R2_ACCESS_KEY_ID=r2-access-key-id:latest,R2_SECRET_ACCESS_KEY=r2-secret-access-key:latest"
```

`--allow-unauthenticated` preserves public audio playback. Uploads, folder creation
and transcript alignment still require a Firebase Bearer ID token with the verified
developer custom claims; teacher registration and developer UI mode do not grant
backend permission. Local configuration files are excluded from source/container
uploads. Do not deploy `env.yaml` or pass credential values on the command line.

If you later use a custom domain, add that origin too in the Cloud Run env var.

Then add the Cloud Run service URL to GitHub Pages localStorage:

```js
localStorage.setItem("toefl_api_gateway_url", "https://YOUR-SERVICE-URL.a.run.app")
```

For local development, copy `apps/api-gateway/.env.example` to the ignored `.env`
and use `gcloud auth application-default login`. Never reuse the exposed R2 key.