const { getAuth } = require("firebase-admin/auth");
const { onCall, HttpsError } = require("firebase-functions/v2/https");

const DEVELOPER_EMAIL = "quickcheck.edu@gmail.com";

exports.ensureDeveloperRole = onCall({ region: "asia-southeast1", maxInstances: 5 }, async request => {
    const auth = request.auth;
    if (!auth?.uid || auth.token.firebase?.sign_in_provider === "anonymous") {
        throw new HttpsError("unauthenticated", "Sign in with the developer account.");
    }
    if (auth.token.email !== DEVELOPER_EMAIL || auth.token.email_verified !== true) {
        throw new HttpsError("permission-denied", "Verified developer access is required.");
    }
    const adminAuth = getAuth();
    const user = await adminAuth.getUser(auth.uid);
    if (user.disabled || user.email !== DEVELOPER_EMAIL || !user.emailVerified) {
        throw new HttpsError("permission-denied", "Verified developer access is required.");
    }
    if (user.customClaims?.role !== "developer") {
        await adminAuth.setCustomUserClaims(auth.uid, { ...user.customClaims, role: "developer" });
    }
    return { role: "developer" };
});
