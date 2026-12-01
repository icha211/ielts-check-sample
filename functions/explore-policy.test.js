const { test } = require("node:test");
const assert = require("node:assert/strict");
const policy = require("./explore-policy");
test("Explore supports the PDF's exact 40 keywords and a maximum of three distinct tags", () => {
    assert.equal(policy.KEYWORDS.length, 40);
    assert.equal(new Set(policy.KEYWORDS).size, 40);
    assert.deepEqual(policy.keywords(["IELTS", "Speaking", "Practice Partner"]), ["IELTS", "Speaking", "Practice Partner"]);
    for (const tags of [["invalid"], ["IELTS", "IELTS"], policy.KEYWORDS.slice(0, 4), "IELTS"]) assert.throws(() => policy.keywords(tags));
});
test("engagement and social-network interactions use exact PDF weights", () => {
    const signals = { a: { view: true, save: true, share: true, comment: 3, like: true }, b: { save: true, comment: 1 } };
    assert.equal(policy.engagement(signals), 25);
    assert.equal(policy.networkScore(signals, new Set(["a"])), 14);
    assert.equal(policy.networkScore(signals, new Set(["b"])), 6);
    assert.equal(policy.learningScore(["IELTS", "Speaking"], { IELTS: 5, Speaking: 4 }), 9);
});
test("partner matching uses all eight PDF weights without inventing matches for missing fields", () => {
    const a = { goals: ["IELTS Preparation"], level: "B1", age: "22-25", gender: "All gender",
        styles: ["Voice Call"], timeline: "1-3 Months", skills: ["Speaking"], activity: ["08:01-12:00"] };
    assert.equal(policy.matchingScore(a, a), 100);
    assert.equal(policy.matchingScore({}, {}), 0);
    for (const [field, weight] of Object.entries(policy.MATCH_WEIGHTS)) {
        const empty = Array.isArray(a[field]) ? [] : "";
        assert.equal(policy.matchingScore(a, { ...a, [field]: empty }), 100 - weight, field);
        assert.equal(policy.matchingBreakdown(a, a)[field], weight);
    }
    assert.equal(policy.matchingScore(a, { ...a, goals: ["IELTS Preparation", "Business English"] }), 90);
    assert.equal(policy.matchingScore(a, { ...a, gender: "Woman" }), 85, "compares identical preferences, not a candidate's gender");
    assert.equal(policy.matchingScore(a, { ...a, activity: ["08:01-12:00", "12:01-16:00"] }), 98);
    assert.equal(policy.matchingScore(a, { ...a, level: "Intermediate" }), 83, "legacy coarse levels are not inferred CEFR values");
    assert.equal(policy.matchingScore({ goals: a.goals, level: "Intermediate", skills: a.skills, styles: a.styles },
        { goals: a.goals, level: "Intermediate", skills: a.skills, styles: a.styles }), 55);
});
test("mixed feeds meet exact 60/20/10/10 quotas when eligible pools are sufficient", () => {
    const pools = Object.fromEntries(["primary", "secondary", "partner", "course"].map(type =>
        [type, Array.from({ length: 30 }, (_, index) => ({ id: `${type}-${index}`, type }))]));
    const items = policy.mixFeed(pools, 30);
    assert.deepEqual(Object.fromEntries(Object.keys(pools).map(type => [type, items.filter(item => item.type === type).length])),
        { primary: 18, secondary: 6, partner: 3, course: 3 });
});
test("shortages borrow one item at a time without losing or duplicating candidates", () => {
    const a = { type: "post", id: "a" }, b = { type: "post", id: "b" }, c = { type: "partner", id: "c" };
    assert.deepEqual(policy.mixFeed({ primary: [], secondary: [a], partner: [c], course: [b] }), [a, c, b]);
    const items = policy.mixFeed({ primary: [a, b], secondary: [a, b], partner: [], course: [] });
    assert.equal(items.length, 2);
    assert.equal(new Set(items.map(item => `${item.type}:${item.id}`)).size, 2);
});
test("practice preferences validate consent and supported options", () => {
    const input = { viewTracking: false, discoverable: false, goals: [], skills: [], styles: [], level: "", age: "", gender: "", timeline: "", activity: [] };
    assert.deepEqual(policy.preferences(input), input);
    for (const change of [{ viewTracking: "yes" }, { discoverable: 1 }, { goals: ["Scholarship"] }, { level: "A3" }, { age: "30+" },
        { gender: "invalid" }, { timeline: "Tomorrow" }, { activity: ["09:00"] }, { activity: false }, { skills: ["Speaking", "Speaking"] }]) assert.throws(() => policy.preferences({ ...input, ...change }));
    assert.equal(policy.preferences({ ...input, level: "A2" }).level, "A2");
    assert.deepEqual(policy.preferences({ ...input, styles: ["Group Discussion"], level: "Intermediate" }).styles, ["Group Discussion"]);
    assert.equal(policy.preferences({ viewTracking: false, discoverable: false }).age, "");
    assert.deepEqual(policy.PRACTICE_OPTIONS.level, ["A1", "A2", "B1", "B2", "C1", "C2"]);
    assert.equal(policy.PRACTICE_OPTIONS.styles.length, 4);
});
test("browser and server keyword catalogs stay identical", () => {
    const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
    const context = vm.createContext({});
    const source = fs.readFileSync(path.join(__dirname, "..", "toefl-sample", "js", "community-model.js"), "utf8").replace(/^export /gm, "");
    vm.runInContext(source + "\nglobalThis.tags = LEARNING_KEYWORDS;", context);
    assert.deepEqual(Array.from(context.tags), Array.from(policy.KEYWORDS));
});
