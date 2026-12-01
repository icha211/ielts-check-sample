const KEYWORDS = Object.freeze([
    "IELTS", "TOEFL", "TOEIC", "PTE", "Duolingo English Test", "Speaking", "Listening", "Reading", "Writing",
    "Grammar", "Vocabulary", "Pronunciation", "English Conversation", "Daily English", "Academic English",
    "Business English", "English for Beginners", "English for Intermediate", "English for Advanced",
    "English Study Tips", "Learning Strategies", "English Quiz", "English Practice", "Mock Test",
    "Exam Preparation", "English Resources", "English Books", "English Movies", "English Podcasts",
    "Study Motivation", "Learning Progress", "Study Partner", "Practice Partner", "Language Exchange",
    "English Community", "Tutor & Teacher", "Online Course", "Scholarship", "Study Abroad", "Education & Learning"
]);
const PRACTICE_OPTIONS = Object.freeze({
    goals: ["IELTS Preparation", "TOEFL ITP Preparation", "TOEFL iBT Preparation", "Duolingo English Test Preparation",
        "Daily English Conversation", "Business English", "Academic English", "English for Beginners", "Scholarship Preparation"],
    level: ["A1", "A2", "B1", "B2", "C1", "C2"],
    age: ["16-18", "19-21", "22-25", "26-30", "31+"],
    gender: ["Man", "Woman", "All gender"],
    skills: ["Speaking", "Listening", "Pronunciation", "Vocabulary", "Grammar", "Writing"],
    styles: ["Voice Call", "Video Call", "Text Conversation", "One-on-One Practice"],
    timeline: ["Within 1 Month", "1-3 Months", "3-6 Months", "6-12 Months", "More Than 1 Year", "No Specific Timeline"],
    activity: ["00:01-04:00", "04:01-08:00", "08:01-12:00", "12:01-16:00", "16:01-20:00", "20:01-24:00"]
});
const MATCH_WEIGHTS = Object.freeze({ goals: 20, level: 17, age: 16, gender: 15, styles: 13, timeline: 9, skills: 5, activity: 5 });
const LEGACY_OPTIONS = Object.freeze({ level: ["Beginner", "Intermediate", "Advanced"], styles: ["Group Discussion"] });
const WEIGHTS = Object.freeze({ view: 5, save: 4, share: 3, comment: 2, like: 1 });
function keywords(value = []) {
    if (!Array.isArray(value) || value.length > 3 || new Set(value).size !== value.length || value.some(item => !KEYWORDS.includes(item))) {
        throw new TypeError("Choose up to three distinct learning keywords.");
    }
    return value;
}
function preferences(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) ||
        typeof input.viewTracking !== "boolean" || typeof input.discoverable !== "boolean") throw new TypeError("Choose valid Explore preferences.");
    const result = { viewTracking: input.viewTracking, discoverable: input.discoverable };
    for (const field of ["goals", "skills", "styles", "activity"]) {
        const values = input[field] ?? [];
        const options = [...PRACTICE_OPTIONS[field], ...(LEGACY_OPTIONS[field] || [])];
        if (!Array.isArray(values) || values.length > options.length ||
            new Set(values).size !== values.length || values.some(value => !options.includes(value))) throw new TypeError(`Choose valid practice ${field}.`);
        result[field] = values;
    }
    for (const field of ["level", "age", "gender", "timeline"]) {
        const value = input[field] ?? "";
        if (typeof value !== "string" || (value && ![...PRACTICE_OPTIONS[field], ...(LEGACY_OPTIONS[field] || [])].includes(value))) throw new TypeError(`Choose a valid practice ${field}.`);
        result[field] = value;
    }
    return result;
}
const overlap = (a = [], b = []) => {
    const union = new Set([...a, ...b]);
    return union.size ? a.filter(value => b.includes(value)).length / union.size : 0;
};
function matchingBreakdown(a, b) {
    return Object.fromEntries(Object.entries(MATCH_WEIGHTS).map(([field, weight]) => [
        field, weight * (["goals", "styles", "skills", "activity"].includes(field)
            ? overlap(a[field], b[field]) : Number(Boolean(a[field]) && a[field] === b[field]))
    ]));
}
function matchingScore(a, b) {
    return Math.round(Object.values(matchingBreakdown(a, b)).reduce((sum, value) => sum + value, 0));
}
function learningScore(tags = [], interests = {}) {
    return tags.reduce((sum, tag) => sum + Math.max(0, Number(interests[tag]) || 0), 0);
}
function engagement(signals = {}) {
    return Object.values(signals).reduce((sum, signal) => sum +
        Object.entries(WEIGHTS).reduce((score, [kind, weight]) => score + weight *
            (kind === "comment" ? Math.max(0, Number(signal.comment) || 0) : Number(signal[kind] === true)), 0), 0);
}
function networkScore(signals = {}, network = new Set()) {
    return Object.entries(signals).filter(([uid]) => network.has(uid)).reduce((sum, [, signal]) =>
        sum + ["save", "share", "comment", "like"].reduce((score, kind) => score + WEIGHTS[kind] *
            (kind === "comment" ? Math.max(0, Number(signal.comment) || 0) : Number(signal[kind] === true)), 0), 0);
}
// One ten-item cycle implements 60/20/10/10. Empty pools borrow eligible items.
function mixFeed(pools, limit = 30) {
    const pattern = ["primary", "primary", "secondary", "primary", "partner", "primary", "secondary", "primary", "course", "primary"];
    const used = new Set(), result = [];
    const take = key => {
        while (pools[key]?.length) {
            const item = pools[key].shift(), identity = `${item.type}:${item.id}`;
            if (!used.has(identity)) { used.add(identity); return item; }
        }
        return null;
    };
    for (let index = 0; index < limit; index++) {
        let item = take(pattern[index % 10]);
        if (!item) for (const key of ["primary", "secondary", "partner", "course", "extra"]) {
            item = take(key);
            if (item) break;
        }
        if (!item) break;
        result.push(item);
    }
    return result;
}
module.exports = { KEYWORDS, PRACTICE_OPTIONS, MATCH_WEIGHTS, WEIGHTS, keywords, preferences, matchingBreakdown, matchingScore, learningScore, engagement, networkScore, mixFeed };
