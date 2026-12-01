const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const policy = require("./explore-policy");

function harness(data) {
    const read = location => location.split("/").filter(Boolean).reduce((value, key) => value?.[key], data);
    const write = (location, value) => {
        const parts = location.split("/").filter(Boolean), key = parts.pop();
        const parent = parts.reduce((node, part) => node[part] ||= {}, data);
        if (value === null) delete parent[key];
        else parent[key] = structuredClone(value);
    };
    const database = { ref(location = "") {
        let ordered = "", count = Infinity, equality, hasEquality = false;
        const target = {
            orderByChild(key) { ordered = key; return target; },
            limitToLast(limit) { count = limit; return target; },
            equalTo(value) { equality = value; hasEquality = true; return target; },
            async get() {
                let value = read(location);
                if (value && (ordered || count !== Infinity)) {
                    let entries = Object.entries(value);
                    if (hasEquality) entries = entries.filter(([, item]) => item[ordered] === equality);
                    entries.sort(([a, x], [b, y]) => ordered ? (x[ordered] > y[ordered] ? 1 : x[ordered] < y[ordered] ? -1 : a.localeCompare(b)) : a.localeCompare(b));
                    value = Object.fromEntries(entries.slice(-count));
                }
                return { val: () => structuredClone(value ?? null) };
            },
            async update(updates) { Object.entries(updates).forEach(([key, value]) => write([location, key].filter(Boolean).join("/"), value)); },
            async transaction(callback) {
                const next = callback(structuredClone(read(location) ?? null));
                if (next !== undefined) write(location, next);
                return { committed: next !== undefined };
            }
        };
        return target;
    } };
    class HttpsError extends Error {
        constructor(code, message) { super(message); this.code = code; }
    }
    const context = vm.createContext({
        exports: {}, console, require(name) {
            if (name === "firebase-admin/database") return { getDatabase: () => database };
            if (name === "firebase-functions/v2/https") return { onCall: (_, callback) => callback, HttpsError };
            if (name === "./explore-policy") return policy;
            if (name === "./community-policy") return require("./community-policy");
            throw new Error(`Unexpected dependency: ${name}`);
        }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, "community-explore.js"), "utf8"), context);
    return async (name, payload = {}, uid = "viewer") => context.exports[name]({
        auth: { uid, token: { email_verified: true, firebase: { sign_in_provider: "password" } } }, data: payload
    });
}

const complete = { viewTracking: false, discoverable: true, goals: ["IELTS Preparation"], level: "B1",
    age: "22-25", gender: "All gender", styles: ["Voice Call"], timeline: "1-3 Months", skills: ["Speaking"], activity: ["08:01-12:00"] };

test("Explore callables persist all eight fields privately and remove discovery on opt-out", async () => {
    const data = {}, call = harness(data);
    await call("saveExplorePreferences", complete);
    assert.deepEqual(data.explore_preferences.viewer, complete);
    assert.deepEqual(Object.keys(data.explore_practice_profiles.viewer).sort(), Object.keys(policy.MATCH_WEIGHTS).sort());
    const setup = await call("getExploreSetup", { uid: "someone-else" });
    assert.equal(setup.preferences.age, "22-25");
    assert.equal(setup.practiceOptions.level.length, 6);
    await call("saveExplorePreferences", { ...complete, discoverable: false });
    assert.equal(data.explore_practice_profiles.viewer, undefined);
    await assert.rejects(call("saveExplorePreferences", { ...complete, activity: ["invalid"] }), { code: "invalid-argument" });
});

test("Following and Global execute exact feed quotas with reciprocal connections and ranked eight-factor partners", async () => {
    const data = {
        explore_preferences: { viewer: complete }, community_posts: {}, explore_signals: {}, community_likes: {},
        message_contacts: { viewer: { friend: { status: "connected" }, oneWay: { status: "connected" } }, friend: { viewer: { status: "connected" } } },
        partnerDirectory: {}, explore_practice_profiles: {}, tutor_courses: {},
        community_private_posts: { friend: { private: { authorId: "friend", createdAt: 200, visibility: "friends" } } }
    };
    for (let index = 0; index < 60; index++) {
        const id = `post${String(index).padStart(2, "0")}`;
        data.community_posts[id] = { authorId: index < 30 ? "friend" : "stranger", createdAt: index, keywords: [index === 59 ? "IELTS" : "Writing"] };
        if (index >= 30 && index < 50) data.community_likes[id] = { friend: true };
    }
    data.explore_signals.post59 = { viewer: { save: true } };
    for (let index = 0; index < 5; index++) {
        const id = `partner${index}`;
        data.partnerDirectory[id] = { displayName: id };
        data.explore_practice_profiles[id] = index === 0 ? complete : { ...complete, age: "19-21" };
        data.tutor_courses[`course${index}`] = { teacherId: id, published: true, createdAt: index, category: index === 0 ? "ielts" : "writing" };
    }
    const call = harness(data);
    const global = await call("getExploreFeed", { mode: "global" });
    assert.equal(global.items.length, 30);
    assert.equal(global.items.filter(item => item.type === "post").length, 24);
    assert.equal(global.items.filter(item => item.type === "partner").length, 3);
    assert.equal(global.items.filter(item => item.type === "course").length, 3);
    assert.equal(global.items.some(item => item.id === "private"), false);
    assert.equal(global.items[0].id, "post59", "learning interests and engagement prioritize IELTS");
    const secondaryIndices = [2, 6, 12, 16, 22, 26];
    assert.ok(secondaryIndices.every(index => global.items[index].network > 0), "20% of Global comes from network interactions");
    assert.equal(global.items.find(item => item.type === "partner").matchingScore, 100);
    assert.equal(global.items.find(item => item.type === "course").id, "course0");
    const following = await call("getExploreFeed", { mode: "following" });
    assert.ok(following.items[0].id === "private");
    assert.equal(following.items.filter(item => item.type === "post" && item.authorId === "friend").length, 18);
    assert.equal(following.items.filter(item => item.type === "post" && item.authorId === "stranger").length, 6);
    assert.equal(new Set(following.items.map(item => `${item.type}:${item.id}`)).size, 30);
    assert.equal(global.relationship, "accepted-connections");
    data.community_blocks = { friend: { viewer: true }, viewer: { partner0: true } };
    const blocked = await call("getExploreFeed", { mode: "following" });
    assert.ok(blocked.items.every(item => item.authorId !== "friend" && item.id !== "partner0" && item.course?.teacherId !== "partner0"));
});

test("view consent gates interest hints and friends-only signals never enter public ranking", async () => {
    const data = {
        community_posts: { post: { authorId: "friend", keywords: ["IELTS"] } },
        community_private_posts: { friend: { private: { authorId: "friend", visibility: "friends" } } },
        message_contacts: { viewer: { friend: { status: "connected" } }, friend: { viewer: { status: "connected" } } },
        explore_preferences: { viewer: complete }
    };
    const call = harness(data), signal = { postId: "post", postLocation: "community_posts/post", kind: "view", enabled: true, visibleMs: 10001 };
    await assert.rejects(call("recordExploreInteraction", signal), { code: "failed-precondition" });
    data.explore_preferences.viewer.viewTracking = true;
    await assert.rejects(call("recordExploreInteraction", { ...signal, visibleMs: 10000 }), { code: "invalid-argument" });
    await call("recordExploreInteraction", signal);
    await call("recordExploreInteraction", signal);
    assert.deepEqual(data.explore_signals.post.viewer, { view: true });
    await call("recordExploreInteraction", { postId: "private", postLocation: "community_private_posts/friend/private", kind: "save", enabled: true });
    assert.equal(data.explore_signals.private, undefined);
    assert.equal(data.explore_user_actions.viewer["private:friend:private"].save, true);
});
