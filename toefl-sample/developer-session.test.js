const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "js", "developer-session.js"), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/^export /gm, "");
const email = "quickcheck.edu@gmail.com";

function fixture(overrides = {}, provision = async () => {}) {
    const values = new Map();
    const user = {
        email, emailVerified: true, refreshToken: "sdk-refresh",
        getIdTokenResult: async force => {
            assert.equal(force, true);
            return {
                token: "sdk-id", expirationTime: "2030-01-01T00:00:00Z",
                claims: { role: "developer", email, email_verified: true }
            };
        },
        ...overrides
    };
    const auth = {
        app: {}, currentUser: null,
        authStateReady: async () => { auth.currentUser = user; }
    };
    const context = vm.createContext({
        auth,
        getFunctions: (app, region) => {
            assert.equal(region, "asia-southeast1");
            return {};
        },
        httpsCallable: (functions, name) => {
            assert.equal(name, "ensureDeveloperRole");
            return provision;
        },
        localStorage: { setItem: (key, value) => values.set(key, value) }
    });
    vm.runInContext(source, context);
    return { context, user, values, auth };
}

test("restores persisted Google developer login after Firebase auth hydration", async () => {
    let provisioned = false;
    const { context, values } = fixture({
        getIdTokenResult: async () => {
            assert.equal(provisioned, true);
            return {
                token: "google-id", expirationTime: "2030-01-01T00:00:00Z",
                claims: { role: "developer", email, email_verified: true }
            };
        }
    }, async () => { provisioned = true; });
    await context.restoreDeveloperSession();
    assert.equal(values.get("toefl_firebase_id_token"), "google-id");
    assert.equal(values.get("toefl_firebase_refresh_token"), "sdk-refresh");
    assert.equal(values.get("toefl_firebase_auth_mode"), "developer");
    assert.equal(values.get("toefl_firebase_auth_email"), email);
    assert.equal(values.get("toefl_firebase_id_token_expiry"), String(Date.parse("2030-01-01T00:00:00Z")));
});

test("missing, ordinary and unverified users cannot provision developer access", async () => {
    for (const overrides of [null, { email: "student@example.test" }, { emailVerified: false }]) {
        const { context, user, values } = fixture(overrides || {}, () => assert.fail("Must not provision this account"));
        await assert.rejects(context.saveDeveloperSession(overrides === null ? null : user), /verified developer account/);
        assert.equal(values.size, 0);
    }
});

test("provisioning failures and invalid token claims never save a developer session", async () => {
    const failed = fixture({}, async () => { throw new Error("Callable unavailable"); });
    await assert.rejects(failed.context.saveDeveloperSession(failed.user), /Callable unavailable/);
    assert.equal(failed.values.size, 0);
    for (const claims of [
        { email, email_verified: true },
        { role: "developer", email, email_verified: false },
        { role: "developer", email: "student@example.test", email_verified: true }
    ]) {
        const { context, user, values } = fixture({
            getIdTokenResult: async () => ({ token: "invalid-id", claims })
        });
        await assert.rejects(context.saveDeveloperSession(user), /did not issue verified developer access/);
        assert.equal(values.size, 0);
    }
});

test("incomplete SDK sessions do not enable developer mode", async () => {
    const { context, user, values } = fixture({ refreshToken: "" });
    await assert.rejects(context.saveDeveloperSession(user), /incomplete developer session/);
    assert.equal(values.size, 0);
});

test("Google sign-in prepares the developer session before redirecting, but not for learners", async () => {
    const authSource = fs.readFileSync(path.join(__dirname, "js", "auth.js"), "utf8");
    const handler = authSource.slice(
        authSource.indexOf("export async function handleGoogleSignIn"),
        authSource.indexOf("\nif (isSignInWithEmailLink")
    ).replace("export ", "");
    for (const accountEmail of [email, "student@example.test"]) {
        const calls = [];
        const user = { email: accountEmail };
        const context = vm.createContext({
            DEVELOPER_EMAIL: email, auth: {}, googleProvider: {},
            marketplaceRoleInput: { value: "student" },
            setSubmitting() {}, showMessage() {}, console,
            signInWithPopup: async () => ({ user }),
            saveUserProfile: async () => calls.push("profile"),
            saveDeveloperSession: async actual => {
                assert.equal(actual, user);
                calls.push("developer");
            },
            registerMarketplaceRole: async () => "student",
            getAdditionalUserInfo: () => ({ isNewUser: false }),
            window: { location: { assign: () => calls.push("redirect") } }
        });
        vm.runInContext(handler, context);
        await context.handleGoogleSignIn();
        assert.deepEqual(calls, accountEmail === email
            ? ["profile", "developer", "redirect"] : ["profile", "redirect"]);
    }
});
