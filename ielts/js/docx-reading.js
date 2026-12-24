// Reads a Reading set from a Word (.docx) file in the February layout:
// "Passage N: Title", question groups ("Questions X–Y" with an instruction),
// and an answer key at the end ("Passage N" then "n.answer" lines).
// Works in the browser and in Node 18+ (uses DecompressionStream, no DOM).

// ---------- zip ----------
async function inflateRaw(data) {
  const ds = new DecompressionStream("deflate-raw");
  const buf = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}

export async function unzipFiles(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 65557; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This is not a valid Word file.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const loff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen));
    const lnl = dv.getUint16(loff + 26, true);
    const lxl = dv.getUint16(loff + 28, true);
    const start = loff + 30 + lnl + lxl;
    const data = bytes.subarray(start, start + csize);
    files[name] = method === 0 ? data : await inflateRaw(data);
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

// ---------- document.xml -> blocks ----------
function decodeXml(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function paraText(xml) {
  let out = "";
  const re = /<w:tab\/>|<w:br\/>|<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[0] === "<w:tab/>") out += "\t";
    else if (m[0] === "<w:br/>") out += " ";
    else out += decodeXml(m[1]);
  }
  return out.replace(/\s+/g, " ").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').trim();
}

export function blocksFromXml(xml) {
  const body = xml.slice(xml.indexOf("<w:body>"));
  const blocks = [];
  const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g;
  let m;
  while ((m = re.exec(body))) {
    const s = m[0];
    if (s.startsWith("<w:tbl>")) {
      const rows = (s.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []).map((r) =>
        (r.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []).map((c) =>
          (c.match(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) || []).map(paraText).filter(Boolean)
        )
      );
      blocks.push({ kind: "tbl", rows });
    } else {
      blocks.push({ kind: "p", text: s === "<w:p/>" ? "" : paraText(s) });
    }
  }
  return blocks;
}

// ---------- blocks -> Reading lines ----------
// Option lines in the source are "A text", "B text" or "i text" (roman numerals for headings).
const LETTER_OPT = /^([A-H])\s+(.+)$/;
const ROMAN_OPT = /^(viii|vii|vi|iv|iii|ii|ix|x|v|i)\s+(.+)$/;
const MCQ_OPT = /^([A-D])\s+(.+)$/;

// Option lines: "A text", "A. text" (letters); "i text" (roman numerals, headings lists).
const LET = /^([A-H])(?:\.|\s)\s*(.+)$/;
// Option written with no space before its text ("Ato test"); only read after a question has started.
const LET_TIGHT = /^([A-H])(?=[a-z])(.+)$/;
const INSTRUCTION_START = /^(Complete|Choose|Write|Answer|Do |Match|Which|Label|List|Passage)/;
const ROMAN = /^(viii|vii|vi|iv|iii|ii|ix|x|v|i)\s+(.+)$/;
const BLANK = /\(?(\d+)\)?\.?\s*_{3,}/g;
const PROMPT_TABLE = /RESTRICTIONS|^(txt\b[\s\/]*)?Create (a|an) /;

// Answer key values: "D (kept weather records)" -> "D"; "A — give up" -> "A"; "B, D" -> "B,D".
function cleanAnswer(v) {
  let s = String(v).replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (/^[A-H] — /.test(s)) s = s[0];
  s = s.replace(/\s*(?:\/|\band\b)\s*/g, ",");
  if (/^[A-H](,\s*[A-H])+$/.test(s)) s = s.replace(/\s+/g, "");
  return s;
}

// kind "reading": "Passage N: Title" sections with text; kind "listening": "SECTION N: Title" with a transcript to skip.
export function readingFromBlocks(blocks, kind = "reading") {
  const label = kind === "listening" ? "Section" : "Passage";
  const errors = [];
  const passages = [];
  const groups = [];
  const key = {};
  const unnumbered = [];
  let mode = "start";
  let passage = null;
  let passageRef = null;
  let keySection = null;
  let group = null;

  // The IMAGE GENERATION PROMPT is written for the picture maker, not the candidate. It runs until its
  // RESTRICTIONS line, or until the next question or section heading. Its lines are skipped, so a
  // numbered description such as "11: a small square building…" is not read as a question.
  let imagePrompt = false;
  for (const b of blocks) {
    if (imagePrompt) {
      // The prompt ends at its RESTRICTIONS or TEXT RULES line, at a table (the prompt's own layout table), or at the next heading.
      if (b.kind === "tbl") { imagePrompt = false; continue; }
      const pt = b.text || "";
      if (/^(QUESTIONS$|Questions\s|ANSWER KEY|SECTION\s|Passage\s|TRANSCRIPT|\d+\s.*_{3,})/i.test(pt)) imagePrompt = false;
      else {
        if (/^(RESTRICTIONS|TEXT RULES):/.test(pt)) imagePrompt = false;
        // "Box 1: …" lines of a flow chart are the candidate's step text, so they are kept.
        if (!/^Box \d+:/.test(pt)) continue;
      }
    } else if (b.kind !== "tbl" && /^IMAGE GENERATION PROMPT/.test(b.text || "")) { imagePrompt = true; continue; }
    if (b.kind === "tbl") {
      // Answer keys are sometimes laid out as tables: "27 | C | 34 | B" (number, answer, number, answer).
      if (mode === "key") {
        for (const row of b.rows) {
          // A cell may hold several key lines, one per paragraph, e.g. "1.FALSE" then "2.TRUE".
          row.forEach((c) => c.forEach((para) => {
            const txt = String(para).replace(/\s+/g, " ").trim();
            const kv = txt.match(/^(\d+)(?:[–-](\d+))?(?:\.\s*|\s+)(.+)$/);
            if (!kv) return;
            const from = Number(kv[1]), to = kv[2] ? Number(kv[2]) : from;
            for (let n = from; n <= to; n++) key[n] = cleanAnswer(kv[3]);
          }));
          // Or the number and the answer sit in two cells: "27 | C".
          const cells = row.map((c) => c.join(" ").replace(/\s+/g, " ").trim());
          for (let i = 0; i + 1 < cells.length; i++) {
            if (/^\d+$/.test(cells[i]) && cells[i + 1]) {
              key[Number(cells[i])] = cleanAnswer(cells[i + 1]);
              i++;
            }
          }
        }
        continue;
      }
      if (group) group.tables.push(b.rows);
      continue;
    }
    const t = b.text;
    if (!t || /^(IMAGE GENERATION PROMPT|CREATOR ONLY|TEXT RESTRICTIONS|ANSWER MARKERS)/.test(t)) continue;
    let m;
    if (kind === "reading" && (m = t.match(/^Passage (\d+): (.+)$/))) {
      // "Passage 2: Questions 14–26" heads a question range inside the passage, it is not a new passage.
      if (/^Questions\s+\d+/i.test(m[2].trim())) { passageRef = Number(m[1]); continue; }
      passage = { part: Number(m[1]), title: m[2].trim(), paras: [] };
      passages.push(passage);
      passageRef = passage.part;
      mode = "passage";
      continue;
    }
    if (kind === "listening" && (m = t.match(/^SECTION (\d+)(?:\s*[:—–-]\s*(.*))?$/i))) {
      const n = Number(m[1]);
      passage = { part: n, title: (m[2] || "").trim() || "Section " + n, paras: [] };
      passages.push(passage);
      passageRef = n;
      mode = "transcript";
      continue;
    }
    if (kind === "listening" && /^QUESTIONS$/i.test(t)) { mode = "group-wait"; continue; }
    if (mode === "transcript") continue;
    if (/^ANSWER KEY$/i.test(t)) { mode = "key"; keySection = passageRef; continue; }
    if ((m = t.match(/^Questions (\d+)[–-](\d+) \(Passage (\d+)\)$/))) {
      passageRef = Number(m[3]);
      mode = "group-wait";
      continue;
    }
    if ((m = t.match(/^Questions (\d+)(?:[–-]| and | to )(\d+)$/))) {
      group = { from: Number(m[1]), to: Number(m[2]), passage: passageRef, lines: [], tables: [], questions: [], paras: [] };
      groups.push(group);
      mode = "group";
      continue;
    }
    if (/^Passage \d+$/.test(t)) { mode = "key"; keySection = Number(t.match(/\d+/)[0]); continue; }
    if (mode === "key") {
      // Keys are "12. B" or "12 B"; a line with no number is kept for the order-based fallback below.
      if ((m = t.match(/^(\d+)(?:[–-](\d+))?(?:\.\s*|\s+)(.+)$/))) {
        const ans = cleanAnswer(m[3]);
        const from = Number(m[1]), to = m[2] ? Number(m[2]) : from;
        for (let n = from; n <= to; n++) key[n] = ans;
      } else {
        unnumbered.push({ section: keySection, text: cleanAnswer(t) });
      }
      continue;
    }
    if (mode === "passage") {
      const lab = t.match(/^([A-G])\s+(?=[A-Z])/);
      passage.paras.push(lab ? lab[1] + "\t" + t.slice(lab[0].length) : t);
      continue;
    }
    if (mode === "group") {
      if (/^Example:/i.test(t)) continue;
      if (/^List of /.test(t)) { group.afterList = true; group.lines.push({ kind: "text", text: t }); continue; }
      const q = t.match(/^(\d+)(?:[–-](\d+))?\.?\s*(.*)$/);
      if (q && Number(q[1]) >= group.from && Number(q[1]) <= group.to) {
        const nq = { num: Number(q[1]), num2: q[2] ? Number(q[2]) : null, text: (q[3] || "").replace(/\s+/g, " ").trim(), opts: [] };
        if (!group.questions.length) group.instrText = group.lines.filter((l) => l.kind === "text").map((l) => l.text).join(" ");
        group.questions.push(nq);
        group.lines.push({ kind: "q", q: nq });
        continue;
      }
      if (/_{3,}/.test(t)) { group.paras.push(t); continue; }
      const isChoice = /Choose the correct letter/i.test(group.instrText || "");
      const cur = group.questions[group.questions.length - 1];
      let o = null;
      if (group.afterList) o = t.match(ROMAN) || t.match(LET);
      else if (isChoice && cur) o = t.match(LET);
      else if (/Choose (TWO|THREE|FOUR) letters/i.test(group.instrText || "")) o = t.match(LET);
      else if (!group.questions.length) o = t.match(LET);
      if (!o && group.questions.length && !INSTRUCTION_START.test(t)) o = t.match(LET_TIGHT);
      if (o) {
        group.lines.push({ kind: "opt", letter: o[1], text: o[2].trim(), q: isChoice && cur ? cur : null });
        continue;
      }
      group.lines.push({ kind: "text", text: t });
    }
  }

  // Blanks that live only in a table or a paragraph ("23 __________") become questions.
  for (const g of groups) {
    const have = new Set(g.questions.map((q) => q.num));
    const sources = [];
    for (const tb of g.tables) if (!PROMPT_TABLE.test(tb.flat(3).join(" "))) sources.push(...tb.flat(2));
    sources.push(...g.paras);
    for (const text of sources) {
      for (const m of String(text).matchAll(BLANK)) {
        const n = Number(m[1]);
        if (n >= g.from && n <= g.to && !have.has(n)) { have.add(n); g.questions.push({ num: n, num2: null, text: "", opts: [] }); }
      }
    }
    g.questions.sort((x, y) => x.num - y.num);
  }

  // Answers without numbers (some keys list one section's answers in order): assign them to that section's questions.
  for (const s2 of new Set(unnumbered.map((u) => u.section))) {
    const list = unnumbered.filter((u) => u.section === s2).map((u) => u.text);
    const qs = groups.filter((g) => g.passage === s2).flatMap((g) => g.questions).filter((q) => key[q.num] === undefined);
    if (qs.length === list.length) qs.forEach((q, i) => { key[q.num] = list[i]; });
  }

  const items = [];
  const lines = [];
  let lastPassage = null;
  let lastTableHead = null;
  let diagramPassage = null;
  let count = 0;
  for (const g of groups) {
    const countAtStart = count;
    const instr = g.lines.filter((l) => l.kind === "text" && !/^List of /.test(l.text))
      .map((l) => l.text).join(" ").replace(/\s+/g, " ").trim();
    const looksLike = (re) => re.test(instr);
    let type = null;
    if (looksLike(/Do the following statements/)) type = /YES/.test(instr) ? "ynng" : "tfng";
    else if (looksLike(/Complete the notes/)) type = "note";
    else if (looksLike(/Complete the summary using the list of words|list of words/i)) type = "summarybox";
    else if (looksLike(/Complete the summary/)) type = "summary";
    else if (looksLike(/Complete the sentences/)) type = "sentence";
    else if (looksLike(/Complete the flow[ -]chart/)) type = "flow";
    else if (looksLike(/Complete the form/)) type = "form";
    else if (looksLike(/Label the (diagram|map|plan)|Complete the (map|plan|diagram)/)) type = "diagram";
    else if (looksLike(/Complete the table/)) type = "table";
    else if (looksLike(/correct heading/)) type = "headings";
    else if (looksLike(/Choose (TWO|THREE|FOUR) letters/i)) type = "mcma";
    else if (looksLike(/Match each statement|each of the following/)) type = "matchfeat";
    else if (looksLike(/Choose the correct letter/)) type = "mcq";
    else if (looksLike(/correct ending/)) type = "matchend";
    else if (looksLike(/Answer the questions/)) type = "short";
    // Matching Information: "Passage 2 has seven paragraphs, A–G. Which paragraph contains …?"
    else if (looksLike(/Which paragraph contains|paragraphs?,?\s*[A-H]\s*[–-]\s*[A-H]\.?\s*Which/i)) type = "matchinfo";
    if (!type) { errors.push("Questions " + g.from + "–" + g.to + ": unknown instruction \"" + instr.slice(0, 60) + "\"."); continue; }

    if (type === "diagram") diagramPassage = g.passage;
    if (g.passage !== lastPassage) { lines.push("## " + label + " " + g.passage); lastPassage = g.passage; }
    lines.push("## Instruction | " + instr);
    const tableOpts = [];
    for (const tb of g.tables) for (const row of tb) {
      const cells = row.map((c) => c.join(" ").replace(/\s+/g, " ").trim());
      // Two-cell rows are "A | text" (letters) or "i | text" (roman numerals, headings lists).
      // Option pairs in a row: "A | text" (letters) or "i | text" (roman numerals), one or more pairs per row.
      const isLabel = (c) => /^[A-H]$/.test(c) || /^(x|ix|viii|vii|vi|iv|v|iii|ii|i)$/i.test(c);
      if (cells.length >= 2 && cells.length % 2 === 0 && cells.every((c, i) => (i % 2 === 0) === isLabel(c) || (i % 2 === 1 && c))) {
        for (let i = 1; i < cells.length; i += 2) tableOpts.push(cells[i]);
        continue;
      }
      for (const cell of row) for (const para of cell) for (const piece of String(para).split(/\s+\/\s+/)) {
        const o = piece.trim().match(LET); if (o) tableOpts.push(o[2].trim());
      }
    }
    const list = g.lines.filter((l) => l.kind === "opt" && !l.q).map((l) => l.text).concat(tableOpts);
    const allRows = g.tables.filter((tb) => !PROMPT_TABLE.test(tb.flat(3).join(" ")));
    const tbl = allRows[0] || null;
    const cellText = (c) => c.join(" ").replace(/\s+/g, " ").trim();
    const sharedText = (text, k) => text.replace(BLANK, (_, n) => (Number(n) === k ? "___" : "(" + n + ")"));
    // Summary text sits in a paragraph, or in a table cell when the summary is laid out as a table.
    const sharedSource = type === "note" && tbl ? tbl.flat(2).join(" / ")
      : g.paras.length ? g.paras.join(" ")
      : allRows.flatMap((tb) => tb.map((r) => r.map(cellText).join(" "))).join(" ");

    if (type === "table" && tbl) {
      const hasHead = !tbl[0].some((c) => BLANK.test(cellText(c))) && tbl.length > 1;
      if (hasHead) {
        const head = tbl[0].map(cellText).join("; ");
        if (head !== lastTableHead) { lines.push("## table-head | " + head); lastTableHead = head; }
      }
    }

    if (type === "mcma") {
      const ans = key[g.from];
      if (ans === undefined) { errors.push("Questions " + g.from + "–" + g.to + ": answer missing in the key."); continue; }
      const span = g.to - g.from + 1;
      const perNumber = [];
      for (let n = g.from; n <= g.to; n++) perNumber.push(key[n]);
      const single = perNumber.every((v) => v !== undefined && /^[A-H]$/.test(v));
      const letters = single ? perNumber : ans.split(",");
      if (letters.length !== span) { errors.push("Questions " + g.from + "–" + g.to + ": the key gives " + letters.length + " answers for " + span + " questions."); continue; }
      const fromInstr = instr.replace(/^Choose (TWO|THREE|FOUR) letters,?\s*[A-H]\s*[–-]\s*[A-H]\.?\s*/i, "");
      // The question itself is the last sentence ending in "?", e.g. "Which TWO of the following … are true?"
      const asked = (instr.match(/([^.]*\?)\s*$/) || [])[1];
      const prompt = asked || fromInstr || (g.questions.find((q) => q.text) || { text: "" }).text;
      // Each question number is scored on its own: one single-answer item per number, in key order.
      for (let i = 0; i < span; i++) {
        const n = g.from + i;
        lines.push("mcq | " + prompt + " (answer for question " + n + ") | " + list.join("; ") + " | " + letters[i]);
        count++;
      }
      continue;
    }

    // Matching Information: the paragraph letters come from the instruction's range, e.g. "A–G".
    const paraRange = instr.match(/(?:paragraphs?|letters?),?\s*([A-H])\s*(?:[–-]|to)\s*([A-H])/i);
    const paraOpts = paraRange
      ? Array.from({ length: paraRange[2].toUpperCase().charCodeAt(0) - paraRange[1].toUpperCase().charCodeAt(0) + 1 },
          (_, i) => "Paragraph " + String.fromCharCode(paraRange[1].toUpperCase().charCodeAt(0) + i))
      : null;

    for (const q of g.questions) {
      const ans = key[q.num];
      if (ans === undefined) { errors.push("Question " + q.num + " has no answer in the key."); continue; }
      let line = null;
      switch (type) {
        case "tfng":
        case "ynng":
          line = type + " | " + q.text + " | " + ans; break;
        case "short":
          line = "short | " + q.text.replace(BLANK, "").replace(/_{3,}/g, "").trim() + " | " + ans; break;
        case "sentence":
          line = "sentence | " + q.text.replace(/_{3,}/g, "___") + " | " + ans; break;
        case "diagram":
          line = "diagram | Label for box " + q.num + " | " + ans; break;
        case "note":
        case "summary":
        case "summarybox": {
          if (!sharedSource) { errors.push("Question " + q.num + ": shared paragraph missing."); break; }
          const text = sharedText(sharedSource, q.num);
          if (type === "summarybox") {
            const words = (g.lines.filter((l) => l.kind === "opt" && !l.q).map((l) => l.text).join("; ")) || list.join("; ");
            line = "summarybox | " + text + " | " + words + " | " + ans;
          } else {
            line = type + " | " + text + " | " + ans;
          }
          break;
        }
        case "flow": {
          const rows = g.tables.filter((tb) => !PROMPT_TABLE.test(tb.flat(3).join(" "))).flatMap((tb) => tb.map((r) => r.map(cellText).join(" "))).concat(g.paras);
          const row = rows.find((r) => new RegExp("(^|\\s)" + q.num + "\\)?\\.?\\s*_{3,}").test(r));
          if (!row) { errors.push("Question " + q.num + ": flow-chart step missing."); break; }
          line = "flow | " + sharedText(row, q.num) + " | " + ans;
          break;
        }
        case "form":
        case "table": {
          const rows = allRows.length ? allRows[0] : null;
          const row = rows && rows.find((r) => r.some((c) => new RegExp("(^|\\s)\\(?" + q.num + "\\)?\\.?\\s*_{3,}").test(cellText(c))));
          if (!row) { errors.push("Question " + q.num + ": table row missing."); break; }
          line = type + " | " + row.map((c) => sharedText(cellText(c), q.num)).join(" — ") + " | " + ans;
          break;
        }
        case "headings":
          line = "headings | " + q.text + " | " + list.join("; ") + " | " + ans; break;
        case "mcq": {
          const opts = g.lines.filter((l) => l.kind === "opt" && l.q === q).map((l) => l.text);
          line = "mcq | " + q.text.replace(/\s*_{3,}\s*$/, "") + " | " + (opts.length ? opts : list).join("; ") + " | " + ans; break;
        }
        case "matchfeat":
          line = "matchfeat | " + q.text.replace(/\s*_{3,}\s*$/, "") + " | " + list.join("; ") + " | " + ans; break;
        case "matchinfo":
          if (!paraOpts) { errors.push("Questions " + g.from + "–" + g.to + ": the paragraph range (e.g. A–G) is missing from the instruction."); break; }
          line = "matchinfo | " + q.text.replace(/\s*_{3,}\s*$/, "") + " | " + paraOpts.join("; ") + " | " + ans; break;
        case "matchend":
          line = "matchend | " + q.text.replace(/\s*_{3,}\s*$/, "") + " | " + list.join("; ") + " | " + ans; break;
      }
      if (line) { lines.push(line); count++; }
    }
    // Every question number in a group must come out as an item; a short group is reported, not skipped.
    const made = count - countAtStart, span = g.to - g.from + 1;
    if (made !== span) errors.push("Questions " + g.from + "–" + g.to + ": " + made + " of " + span + " questions were imported. Check the layout of this group.");
  }

  const passagesText = kind === "listening"
    ? passages.map((p) => "## Section " + p.part + " | " + p.title).join("\n") + "\n"
    : passages.map((p) => "## Passage " + p.part + " | " + p.title + "\n\n" + p.paras.join("\n\n")).join("\n\n") + "\n";
  if (!count) errors.push("No questions were found in this file. This layout is not supported yet.");
  return { passagesText, itemsText: lines.join("\n") + "\n", errors, diagramPassage, passages: passages.length, questions: count };
}

export async function readingFromDocx(bytes) {
  const files = await unzipFiles(bytes);
  const xml = new TextDecoder().decode(files["word/document.xml"]);
  if (!xml) throw new Error("The Word file has no document text.");
  return readingFromBlocks(blocksFromXml(xml));
}

export async function listeningFromDocx(bytes) {
  const files = await unzipFiles(bytes);
  const xml = new TextDecoder().decode(files["word/document.xml"]);
  if (!xml) throw new Error("The Word file has no document text.");
  return readingFromBlocks(blocksFromXml(xml), "listening");
}

// Writing: "WRITING TASK 1" / "WRITING TASK 2" sections. Each task gives its minutes, the prompt
// (paragraphs before "Write at least N words."), and the minimum words. The IMAGE GENERATION PROMPT
// block is for the picture maker and is not part of the candidate's question.
export function writingFromBlocks(blocks) {
  const paras = blocks.filter((b) => b.kind !== "tbl" && b.text).map((b) => b.text.trim()).filter(Boolean);
  const tasks = [];
  let cur = null;
  for (const t of paras) {
    let m;
    if ((m = t.match(/^WRITING TASK (\d)$/i))) {
      cur = { n: Number(m[1]), minutes: null, words: null, lines: [], done: false, skipping: false };
      tasks.push(cur);
      continue;
    }
    if (!cur || cur.done) continue;
    if (/^IMAGE GENERATION PROMPT/i.test(t)) { cur.skipping = true; continue; }
    if (cur.skipping) continue;
    if ((m = t.match(/^You should spend about (\d+) minutes/i))) { cur.minutes = Number(m[1]); continue; }
    if ((m = t.match(/^Write at least (\d+) words/i))) { cur.words = Number(m[1]); cur.done = true; continue; }
    if (/^Write about the following topic:?$/i.test(t)) continue;
    cur.lines.push(t);
  }
  const errors = [];
  const items = tasks.map((task) => {
    const prompt = task.lines.join(" ").replace(/\s+/g, " ").trim();
    if (!prompt) errors.push("Task " + task.n + ": the question text is missing.");
    if (!task.words) errors.push("Task " + task.n + ": the line \"Write at least … words\" is missing.");
    return { num: task.n, part: 1, type: "essay", prompt, words: task.words || 150, minutes: task.minutes || (task.n === 1 ? 20 : 40) };
  });
  if (items.length !== 2) errors.push("A Writing set needs 2 tasks. Found " + items.length + ".");
  return { items, errors };
}

export async function writingFromDocx(bytes) {
  const files = await unzipFiles(bytes);
  const xml = new TextDecoder().decode(files["word/document.xml"]);
  if (!xml) throw new Error("The Word file has no document text.");
  return writingFromBlocks(blocksFromXml(xml));
}

// Speaking: the script (.txt) has the examiner's lines, split by [SPLIT]. Each block with a question
// is one item; the cue card block is Part 2; questions after it are Part 3. Each spoken block has a
// recorded clip (Section_3_Bagian_N.mp3, N counted over the spoken blocks). The [CUE CARD] block is
// display only: the clip after it is the examiner reading the cue card, which belongs to the cue item.
export function speakingFromText(text) {
  const raw = String(text || "").split(/\r?\n/).map((l) => l.trim());
  const blocks = [[]];
  raw.forEach((l) => {
    if (l === "[SPLIT]") blocks.push([]);
    else if (l) blocks[blocks.length - 1].push(l);
  });
  const items = [];
  const errors = [];
  let seenCue = false;
  let clip = 0;
  blocks.forEach((lines) => {
    if (!lines.length) return;
    if (lines.some((l) => l === "[CUE CARD]")) {
      const end = lines.indexOf("[/CUE CARD]");
      const body = lines.slice(lines.indexOf("[CUE CARD]") + 1, end > -1 ? end : lines.length);
      const said = body.indexOf("You should say:");
      seenCue = true;
      items.push({ type: "cue", prompt: body[0] || "", bullets: said >= 0 ? body.slice(said + 1) : body.slice(1), seconds: 120, part: 2, clip: clip + 1 });
      return;
    }
    clip++;
    // The examiner's question is the block's text without its lead-in ("Thank you.", "Now, I'd like…").
    const joined = lines.map((l) => l.replace(/^M:\s*/, "")).join(" ").replace(/\s+/g, " ").trim();
    const hasQuestion = (joined.match(/[^.!?]*\?/g) || []).some((q) => q.trim().split(/\s+/).length >= 4);
    if (!hasQuestion) return;
    const prompt = (joined.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [])
      .map((x) => x.trim())
      .filter((x) => !/^(Thank you|Now, I'd like|Now, in this)/i.test(x))
      .join(" ")
      .trim();
    if (!prompt) return;
    const part = seenCue ? 3 : 1;
    items.push({ type: "speak", prompt, seconds: part === 1 ? 30 : 60, part, clip });
  });
  if (!seenCue) errors.push("No Part 2 cue card was found in the script.");
  if (!items.length) errors.push("No examiner questions were found in the script.");
  return { items, errors };
}

// audioByClip: clip number → uploaded audio URL. A question without a clip gets no audio and the
// browser voice is used in the test.
export function speakingLines(items, audioByClip = {}) {
  return items.map((it) => {
    const url = audioByClip[it.clip] || "";
    return it.type === "cue"
      ? ["cue", it.prompt, it.bullets.join("; "), it.seconds, it.part, url].join(" | ").replace(/ \| $/, "")
      : ["speak", it.prompt, it.seconds, it.part, url].join(" | ").replace(/ \| $/, "");
  });
}
