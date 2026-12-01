import { auth } from "./firebase-config.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";

const DEVELOPER_EMAIL = "quickcheck.edu@gmail.com";
const ensureDeveloperRole = httpsCallable(getFunctions(auth.app, "asia-southeast1"), "ensureDeveloperRole");

export async function saveDeveloperSession(user) {
    if (!user || user.email?.toLowerCase() !== DEVELOPER_EMAIL || !user.emailVerified) {
        throw new Error("Sign in with the verified developer account before uploading audio.");
    }

    await ensureDeveloperRole();
    const result = await user.getIdTokenResult(true);
    if (result.claims.role !== "developer" || result.claims.email_verified !== true
        || result.claims.email?.toLowerCase() !== DEVELOPER_EMAIL) {
        throw new Error("Firebase did not issue verified developer access. Sign in again and retry.");
    }
    if (!result.token || !user.refreshToken) {
        throw new Error("Firebase returned an incomplete developer session. Sign in again and retry.");
    }

    localStorage.setItem("toefl_firebase_id_token", result.token);
    localStorage.setItem("toefl_firebase_id_token_expiry", String(Date.parse(result.expirationTime)));
    localStorage.setItem("toefl_firebase_refresh_token", user.refreshToken);
    localStorage.setItem("toefl_firebase_auth_email", DEVELOPER_EMAIL);
    localStorage.setItem("toefl_firebase_auth_mode", "developer");
}

export async function restoreDeveloperSession() {
    await auth.authStateReady();
    await saveDeveloperSession(auth.currentUser);
}
