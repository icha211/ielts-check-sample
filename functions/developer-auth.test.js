const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const email = "quickcheck.edu@gmail.com";
const source = fs.readFileSync(path.join(__dirname, "developer-auth.js"), "utf8");

function fixture(user = { email, emailVerified: true, customClaims: { existing: true } }) {
    const writes = [];
    const exports = {};
    class HttpsError extends Error {
        constructor(code, message) { super(message); this.code = code; }
    }
    vm.runInNewContext(source, {
        exports,
        require: name => {
            if (name === "firebase-admin/auth") return { getAuth: () => ({
                getUser: async uid => { assert.equal(uid, "developer-uid"); return user; },
                setCustomUserClaims: async (uid, claims) => writes.push({ uid, claims })
            }) };
            assert.equal(name, "firebase-functions/v2/https");
            return {
                HttpsError,
                onCall: (options, handler) => {
                    assert.equal(options.region, "asia-southeast1");
                    return handler;
                }
            };
        }
    });
    return { handler: exports.ensureDeveloperRole, writes };
}

function request(token = {}) {
    return { auth: { uid: "developer-uid", token: { email, email_verified: true, ...token } } };
}

test("only verified developer identity can obtain the role, preserving other claims", async () => {
    const { handler, writes } = fixture();
    await handler(request());
    assert.equal(writes.length, 1);
    assert.equal(writes[0].uid, "developer-uid");
    assert.equal(writes[0].claims.role, "developer");
    assert.equal(writes[0].claims.existing, true);
});

test("missing, anonymous, ordinary and unverified callers cannot grant roles", async () => {
    for (const [input, code] of [
        [{}, "unauthenticated"],
        [request({ firebase: { sign_in_provider: "anonymous" } }), "unauthenticated"],
        [request({ email: "student@example.test" }), "permission-denied"],
        [request({ email_verified: false }), "permission-denied"]
    ]) {
        const { handler, writes } = fixture();
        await assert.rejects(handler(input), error => error.code === code);
        assert.equal(writes.length, 0);
    }
});

test("server account must still be enabled and verified with the developer email", async () => {
    for (const user of [
        { email, emailVerified: true, disabled: true },
        { email, emailVerified: false },
        { email: "student@example.test", emailVerified: true }
    ]) {
        const { handler, writes } = fixture(user);
        await assert.rejects(handler(request()), error => error.code === "permission-denied");
        assert.equal(writes.length, 0);
    }
});

test("existing developer claims do not trigger another account mutation", async () => {
    const { handler, writes } = fixture({ email, emailVerified: true, customClaims: { role: "developer" } });
    await handler(request());
    assert.equal(writes.length, 0);
});
