const WORD_RE = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;

function siteRoot() {
  const path = location.pathname;
  const mark = "/web/";
  const at = path.indexOf(mark);
  if (at >= 0) return path.slice(0, at);
  return path.replace(/\/web\/index\.html$/, "").replace(/\/web$/, "");
}

function siteUrl(path) {
  return `${siteRoot()}${path.startsWith("/") ? path : `/${path}`}`;
}
const ROW = 72;
const PAGE = 40;
const YEARS = [];
for (let year = 1998; year <= 2026; year += 1) YEARS.push(year);

const FUNCTION_WORDS = new Set(`
a an the of to and in that is for on with as by at or from it this these those
be am are was were been being
do does did doing have has had having
i you he she we they me him her us them
my your his its our their mine yours hers ours theirs
will would shall should can could may might must
not no nor but if so than then too very just also only more because while since until whether
into over after before between through during without within upon about
what which who whom whose how when where why there here
all most some other many much such even one out each every both few own same
up down off again once
write answer following read words sheet point points paragraph
don't doesn't didn't it's that's there's they're we're you're i'm i've
isn't aren't wasn't weren't can't couldn't won't wouldn't shouldn't
`.split(/\s+/).filter(Boolean));

const KIND_LABEL = {
  cloze: "完形",
  reading: "阅读",
  new_type: "新题型",
  translation: "翻译",
  writing: "写作",
};

const SUBTYPE_LABEL = {
  gap_fill: "七选五",
  heading_matching: "小标题",
  ordering: "排序",
  matching: "匹配",
  translation_full: "全文翻译",
  translation_sentences: "划线句",
};

const ROLE_LABEL = {
  passage: "文章",
  stem: "题干",
  option: "选项",
  shared_option: "共用选项",
  prompt: "题面",
};

const EXAM_ORDER = { 英语: 0, 英语一: 1, 英语二: 2 };

const CONTRACTIONS = new Set("it's that's there's he's she's what's who's let's here's they're we're you're i'm i've i'd i'll don't doesn't didn't isn't aren't wasn't weren't can't couldn't won't wouldn't shouldn't hasn't haven't hadn't".split(" "));

const POS_NAME = {
  n: "名词",
  v: "动词",
  j: "形容词",
  a: "形容词",
  r: "副词",
  i: "介词",
  p: "代词",
  c: "连词",
  d: "限定词",
  m: "数词",
  u: "感叹词",
  t: "小品词",
};

const state = {
  spans: [],
  postings: new Map(),
  questions: new Map(),
  lex: new Map(),
  rows: [],
  query: "",
  selected: "",
  exam: "all",
  kind: "all",
  pos: "all",
  from: 1998,
  to: 2026,
  hideFunction: true,
  shownHits: PAGE,
  maxCount: 1,
  flashYear: 0,
};

const els = {
  brand: document.querySelector("#brand-sub"),
  form: document.querySelector("#search-form"),
  q: document.querySelector("#q"),
  clear: document.querySelector("#clear-q"),
  hide: document.querySelector("#hide-fn"),
  from: document.querySelector("#year-from"),
  to: document.querySelector("#year-to"),
  list: document.querySelector("#list"),
  spacer: document.querySelector("#spacer"),
  rows: document.querySelector("#rows"),
  meta: document.querySelector("#list-meta"),
  detail: document.querySelector("#detail"),
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function readHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (params.has("q")) state.query = params.get("q");
  if (params.has("w")) state.selected = params.get("w");
  if (params.has("exam")) state.exam = params.get("exam");
  if (params.has("kind")) state.kind = params.get("kind");
  if (params.has("pos")) state.pos = params.get("pos");
  if (params.has("from")) state.from = Number(params.get("from")) || 1998;
  if (params.has("to")) state.to = Number(params.get("to")) || 2026;
  if (params.get("all") === "1") state.hideFunction = false;
}

function writeHash() {
  const params = new URLSearchParams();
  if (state.query) params.set("q", state.query);
  if (state.selected) params.set("w", state.selected);
  if (state.exam !== "all") params.set("exam", state.exam);
  if (state.kind !== "all") params.set("kind", state.kind);
  if (state.pos !== "all") params.set("pos", state.pos);
  if (state.from !== 1998) params.set("from", String(state.from));
  if (state.to !== 2026) params.set("to", String(state.to));
  if (!state.hideFunction) params.set("all", "1");
  const next = params.toString();
  const url = next ? `#${next}` : location.pathname + location.search;
  history.replaceState(null, "", url);
}

function spanVisible(span) {
  if (state.exam !== "all" && span.exam !== state.exam) return false;
  if (state.kind !== "all" && span.kind !== state.kind) return false;
  if (span.year < state.from || span.year > state.to) return false;
  return true;
}

function questionKey(span) {
  return `${span.id}|${span.kind}|${span.block || ""}`;
}

function numbersFor(span) {
  const value = state.questions.get(questionKey(span));
  if (!value || !value.length) return [];
  if (typeof value[0] === "number") return value;
  const text = (span.text || "").replace(/\s+/g, " ");
  const found = value.find((item) => item.hint && text.includes(item.hint.slice(0, 40)));
  return (found || value[value.length - 1]).numbers || [];
}

function formatQuestions(numbers) {
  if (!numbers || !numbers.length) return "";
  const parts = [];
  let start = numbers[0];
  let prev = numbers[0];
  for (let i = 1; i <= numbers.length; i += 1) {
    const current = numbers[i];
    if (current === prev + 1) {
      prev = current;
      continue;
    }
    parts.push(start === prev ? String(start) : `${start}-${prev}`);
    start = current;
    prev = current;
  }
  return `第 ${parts.join("、")} 题`;
}

function placeLabel(span) {
  const kindLabel = KIND_LABEL[span.kind] || span.kind;
  const subtype = SUBTYPE_LABEL[span.subtype];
  const bits = [];
  if (span.block) bits.push(span.block);
  else bits.push(kindLabel);
  if (span.block && !span.block.includes(kindLabel)) bits.unshift(kindLabel);
  if (subtype && !bits.some((bit) => bit.includes(subtype))) {
    const at = Math.min(1, bits.length);
    bits.splice(at, 0, subtype);
  }
  if (span.number != null) bits.push(`第 ${span.number} 题`);
  else {
    const range = formatQuestions(numbersFor(span));
    if (range) bits.push(`对应${range}`);
  }
  if (span.role === "option" && span.option) bits.push(`选项 ${span.option}`);
  else if (span.role === "shared_option" && span.option) bits.push(`选项 ${span.option}`);
  else bits.push(ROLE_LABEL[span.role] || span.role);
  return bits.join(" · ");
}

function snippet(text, start, length) {
  const wordEnd = start + length;
  let from = Math.max(0, start - 90);
  let to = Math.min(text.length, wordEnd + 110);
  const sentenceStart = Math.max(text.lastIndexOf(". ", start), text.lastIndexOf("? ", start), text.lastIndexOf("! ", start));
  if (sentenceStart >= start - 180) from = sentenceStart + 2;
  const sentenceEnd = [". ", "? ", "! "].map((mark) => text.indexOf(mark, wordEnd)).filter((index) => index !== -1);
  if (sentenceEnd.length) {
    const end = Math.min(...sentenceEnd);
    if (end <= wordEnd + 180) to = end + 1;
  }
  const clean = (value) => value.replace(/\s+/g, " ");
  return {
    before: `${from > 0 ? "…" : ""}${clean(text.slice(from, start))}`,
    word: clean(text.slice(start, wordEnd)),
    after: `${clean(text.slice(wordEnd, to))}${to < text.length ? "…" : ""}`,
  };
}

function lexHas(word) {
  return state.lex.has(word);
}

function entryOf(word) {
  const hit = state.lex.get(word);
  if (!hit) return null;
  if ((!hit.z || !hit.p || !hit.p.length) && hit.l && state.lex.get(hit.l)) {
    const lemma = state.lex.get(hit.l);
    return {
      p: hit.p && hit.p.length ? hit.p : lemma.p,
      z: hit.z || lemma.z,
      f: hit.f || lemma.f,
      l: hit.l,
    };
  }
  return hit;
}

function posBucket(code) {
  if (code === "n") return "n";
  if (code === "v") return "v";
  if (code === "j" || code === "a") return "j";
  if (code === "r") return "r";
  if (!code) return "none";
  return "other";
}

function matchesPos(word) {
  if (state.pos === "all") return true;
  const entry = entryOf(word);
  if (state.pos === "none") return !entry;
  if (!entry) return false;
  const codes = sensesOf(entry).map((sense) => sense.p).filter(Boolean);
  if (!codes.length) return state.pos === "other";
  return codes.some((code) => posBucket(code) === state.pos);
}

function sensesOf(entry) {
  if (!entry) return [];
  if (entry.s && entry.s.length) return entry.s.filter((sense) => sense.z || sense.p);
  const codes = entry.p && entry.p.length ? entry.p : [];
  if (!entry.z && !codes.length) return [];
  if (!codes.length) return [{ p: "", z: entry.z }];
  return codes.map((code) => ({ p: code, z: entry.z || "" }));
}

function glossText(word) {
  const entry = entryOf(word);
  const senses = sensesOf(entry);
  if (!senses.length) return entry ? "未标词性" : "未收录";
  return senses.map((sense) => {
    const name = sense.p ? (POS_NAME[sense.p] || "其他") : "未标词性";
    return sense.z ? `${name} ${sense.z}` : name;
  }).join("；");
}

function posText(entry) {
  if (!entry) return "未收录";
  if (!entry.p || !entry.p.length) return "未标词性";
  const names = [];
  entry.p.forEach((code) => {
    const name = POS_NAME[code] || "其他";
    if (!names.includes(name)) names.push(name);
  });
  return names.join(" / ");
}

function locateParts(raw, parts) {
  const lower = raw.toLowerCase().replace(/[’‘]/g, "'");
  let cursor = 0;
  const found = [];
  for (const part of parts) {
    const at = lower.indexOf(part, cursor);
    if (at < 0) return null;
    found.push({ word: part, rel: at, len: part.length });
    cursor = at + part.length;
  }
  return found;
}

const SPLIT_SKIP = new Set("ing tion sion ness ment able ible ive ers ies ied ted ting ity ism ist ous ish ally ely ents ate ite".split(" "));
const GLUE_WORDS = new Set("of in on to at or an as by be is it we he if do up so no and the for".split(" "));
const PREFIXES = new Set("bio pre anti non eco sci mid sub semi mini multi auto post pro self over under inter super co re un".split(" "));

function betterSplit(next, prev) {
  if (!prev) return true;
  if (next.length !== prev.length) return next.length < prev.length;
  const glue = (parts) => parts.filter((part) => GLUE_WORDS.has(part)).length;
  const nextGlue = glue(next);
  const prevGlue = glue(prev);
  if (nextGlue !== prevGlue) return nextGlue > prevGlue;
  const min = (parts) => Math.min(...parts.map((part) => part.length));
  if (min(next) !== min(prev)) return min(next) > min(prev);
  return next[0].length > prev[0].length;
}

function segmentPlain(word) {
  if (!word || word.length < 6 || lexHas(word) || word.includes("-") || word.includes("'")) return null;
  const best = Array(word.length + 1).fill(null);
  best[0] = [];
  for (let i = 0; i < word.length; i += 1) {
    if (!best[i]) continue;
    for (let j = i + 2; j <= word.length; j += 1) {
      const part = word.slice(i, j);
      if (part.length < 3 && !GLUE_WORDS.has(part)) continue;
      if (PREFIXES.has(part) || SPLIT_SKIP.has(part) || !lexHas(part)) continue;
      const next = best[i].concat(part);
      if (betterSplit(next, best[j])) best[j] = next;
    }
  }
  if (!best[word.length] || best[word.length].length < 2) return null;
  return best[word.length];
}

function knownPiece(part) {
  return lexHas(part) || GLUE_WORDS.has(part);
}

function expandBit(bit) {
  if (bit.length < 3 && !GLUE_WORDS.has(bit)) return null;
  if (knownPiece(bit)) return [bit];
  return segmentPlain(bit);
}

function gluedSuffix(previous, bit) {
  if (!previous) return null;
  for (let size = bit.length - 3; size >= 5; size -= 1) {
    const suffix = bit.slice(bit.length - size);
    const stem = bit.slice(0, bit.length - size);
    if (stem.length < 3 || !lexHas(suffix)) continue;
    const compound = `${previous}-${stem}`;
    if (lexHas(compound)) return [compound, suffix];
  }
  return null;
}

function hyphenParts(word) {
  const bits = word.split("-");
  if (bits.length < 2 || bits.some((bit) => !bit)) return null;
  if (bits[0].length <= 5 && PREFIXES.has(bits[0])) return null;
  const pieces = [];
  for (let index = 0; index < bits.length; index += 1) {
    const expanded = expandBit(bits[index]);
    if (expanded) {
      pieces.push(...expanded);
      continue;
    }
    const glued = gluedSuffix(bits[index - 1], bits[index]);
    if (!glued) return null;
    pieces.pop();
    pieces.push(...glued);
  }
  if (pieces.length < 2 || pieces.some((part) => SPLIT_SKIP.has(part) || (part.length < 3 && !GLUE_WORDS.has(part)))) return null;
  return pieces;
}

function splitApostrophe(word) {
  if (!word.includes("'") || /^[a-z][a-z-]*'s$/.test(word) || word.endsWith("'")) return null;
  let bits = word.split("'");
  if (bits[bits.length - 1] === "s") bits = bits.slice(0, -1);
  if (bits.length < 2 || bits.some((bit) => bit.length < 2)) return null;
  const pieces = [];
  for (const bit of bits) {
    const expanded = expandBit(bit);
    if (!expanded) return null;
    pieces.push(...expanded);
  }
  return pieces.length >= 2 ? pieces : null;
}

function camelParts(raw) {
  if (!/[a-z][A-Z]/.test(raw)) return null;
  const bits = raw.split(/(?<=[a-z])(?=[A-Z])/).map((bit) => bit.toLowerCase());
  if (bits.length < 2 || bits.some((bit) => bit.length < 3 && !GLUE_WORDS.has(bit))) return null;
  const joiners = new Set("of to and the in on at for or".split(" "));
  if (bits.length === 2 && raw.length < 16 && bits.every((bit) => knownPiece(bit)) && !joiners.has(bits[0])) return null;
  const pieces = [];
  for (const bit of bits) {
    if (knownPiece(bit)) {
      pieces.push(bit);
      continue;
    }
    if (bit.length >= 12) {
      const inner = segmentPlain(bit);
      if (inner) {
        pieces.push(...inner);
        continue;
      }
    }
    if (bit.length >= 4) {
      pieces.push(bit);
      continue;
    }
    return null;
  }
  if (!pieces.some((part) => knownPiece(part))) return null;
  return pieces;
}

function piecesOf(surface) {
  const raw = surface.replace(/[’‘]/g, "'");
  const lower = raw.toLowerCase();
  const whole = (word) => [{ word, rel: 0, len: raw.length }];
  if (CONTRACTIONS.has(lower)) return whole(lower);
  let word = lower;
  if (/^[a-z][a-z-]*'s$/.test(word)) word = word.slice(0, -2);
  else if (word.endsWith("'")) word = word.slice(0, -1);
  if (word.length < 2 && word !== "a" && word !== "i") return [];
  if (lexHas(word)) return whole(word);
  const brokenName = splitApostrophe(word);
  if (brokenName) {
    const located = locateParts(raw, brokenName);
    if (located) return located;
  }
  if (word.includes("-")) {
    const parts = hyphenParts(word);
    if (parts) {
      const located = locateParts(raw, parts);
      if (located) return located;
    }
    const closed = word.replace(/-/g, "");
    if (closed !== word && lexHas(closed)) return whole(closed);
    return whole(word);
  }
  const mixed = raw !== lower;
  if (mixed) {
    const camel = camelParts(raw);
    if (camel) {
      const located = locateParts(raw, camel);
      if (located) return located;
    }
  }
  const broken = segmentPlain(word);
  const usable = broken && (!mixed || word.length >= 16 || broken.length >= 3) ? broken : null;
  if (usable) {
    const located = locateParts(raw, usable);
    if (located) return located;
  }
  return whole(word);
}

function indexSpans(lines) {
  const questionSets = new Map();
  lines.forEach((line) => {
    const raw = JSON.parse(line);
    if (raw.role === "instructions" || raw.overlaps_passage) return;
    const span = {
      id: raw.id,
      year: raw.year,
      exam: raw.exam,
      kind: raw.kind,
      subtype: raw.subtype,
      block: raw.block,
      role: raw.role,
      number: raw.number,
      option: raw.option,
      text: raw.text,
    };
    const si = state.spans.length;
    state.spans.push(span);
    if (span.number != null && (span.role === "stem" || span.role === "option" || span.role === "prompt")) {
      const key = questionKey(span);
      if (!questionSets.has(key)) questionSets.set(key, new Set());
      questionSets.get(key).add(span.number);
    }
    WORD_RE.lastIndex = 0;
    let match;
    while ((match = WORD_RE.exec(span.text))) {
      piecesOf(match[0]).forEach((piece) => {
        if (piece.word.length < 2 && piece.word !== "a" && piece.word !== "i") return;
        let list = state.postings.get(piece.word);
        if (!list) {
          list = [];
          state.postings.set(piece.word, list);
        }
        list.push({ si, start: match.index + piece.rel, len: piece.len });
      });
    }
  });
  questionSets.forEach((set, key) => {
    state.questions.set(key, [...set].sort((a, b) => a - b));
  });
}

function normalizeQuery(value) {
  let query = String(value || "").trim().toLowerCase().replace(/[’‘]/g, "'");
  if (/^[a-z][a-z-]*'s$/.test(query) && !CONTRACTIONS.has(query)) query = query.slice(0, -2);
  return query;
}

function computeRows() {
  const query = normalizeQuery(state.query);
  const folded = query.replace(/-/g, "");
  const rows = [];
  state.postings.forEach((posts, word) => {
    if (!query && state.hideFunction && FUNCTION_WORDS.has(word)) return;
    if (query && !word.includes(query) && !word.replace(/-/g, "").includes(folded)) return;
    if (!matchesPos(word)) return;
    let count = 0;
    for (const post of posts) {
      if (spanVisible(state.spans[post.si])) count += 1;
    }
    if (count) rows.push({ word, count });
  });
  if (query && !rows.length) {
    const pieces = [...new Set(piecesOf(query).map((piece) => piece.word))];
    pieces.forEach((word) => {
      if (word === query || rows.some((row) => row.word === word)) return;
      const posts = state.postings.get(word);
      if (!posts || !matchesPos(word)) return;
      let count = 0;
      for (const post of posts) {
        if (spanVisible(state.spans[post.si])) count += 1;
      }
      if (count) rows.push({ word, count });
    });
  }
  rows.sort((a, b) => {
    const exact = (word) => word === query || word.replace(/-/g, "") === folded;
    const ae = query && exact(a.word) ? 0 : 1;
    const be = query && exact(b.word) ? 0 : 1;
    if (ae !== be) return ae - be;
    return b.count - a.count || a.word.localeCompare(b.word);
  });
  return rows;
}

function hitsFor(word) {
  const posts = state.postings.get(word) || [];
  const hits = [];
  for (const post of posts) {
    const span = state.spans[post.si];
    if (!spanVisible(span)) continue;
    hits.push({ span, start: post.start, len: post.len, si: post.si });
  }
  hits.sort((a, b) => {
    if (a.span.year !== b.span.year) return b.span.year - a.span.year;
    const exam = (EXAM_ORDER[a.span.exam] ?? 9) - (EXAM_ORDER[b.span.exam] ?? 9);
    if (exam) return exam;
    const an = a.span.number == null ? 999 : a.span.number;
    const bn = b.span.number == null ? 999 : b.span.number;
    if (an !== bn) return an - bn;
    return a.start - b.start;
  });
  return hits;
}

function renderWindow() {
  const total = state.rows.length;
  const scroll = els.list.scrollTop;
  const view = els.list.clientHeight || 600;
  const start = Math.max(0, Math.floor(scroll / ROW) - 8);
  const end = Math.min(total, Math.ceil((scroll + view) / ROW) + 8);
  els.spacer.style.height = `${total * ROW}px`;
  els.rows.style.transform = `translateY(${start * ROW}px)`;
  els.rows.replaceChildren();
  const query = normalizeQuery(state.query);
  for (let index = start; index < end; index += 1) {
    const row = state.rows[index];
    const button = el("button", `row${row.word === state.selected ? " on" : ""}`);
    button.type = "button";
    button.style.height = `${ROW}px`;
    button.setAttribute("data-word", row.word);
    button.setAttribute("aria-pressed", row.word === state.selected ? "true" : "false");
    button.append(el("span", "rank", String(index + 1)));
    const cell = el("span", "word-cell");
    const word = el("span", "word");
    paintQuery(word, row.word, query);
    const bar = el("i", "bar");
    const scale = state.maxCount > 1500
      ? Math.sqrt(row.count) / Math.sqrt(state.maxCount)
      : row.count / state.maxCount;
    bar.style.setProperty("--w", `${Math.max(8, scale * 100)}%`);
    cell.append(word);
    const gloss = glossText(row.word);
    if (gloss) cell.append(el("span", "gloss", gloss));
    cell.append(bar);
    button.append(cell, el("span", "count", row.count.toLocaleString("zh-CN")));
    els.rows.append(button);
  }
  els.meta.textContent = total ? `${total.toLocaleString("zh-CN")} 个词` : "没有匹配的词";
}

function paintQuery(node, word, query) {
  if (!query) {
    node.textContent = word;
    return;
  }
  const at = word.indexOf(query);
  if (at < 0) {
    node.textContent = word;
    return;
  }
  node.append(
    document.createTextNode(word.slice(0, at)),
    el("mark", null, word.slice(at, at + query.length)),
    document.createTextNode(word.slice(at + query.length)),
  );
}

function renderDetail() {
  els.detail.replaceChildren();
  const word = state.selected;
  if (!word) {
    const box = el("div", "empty");
    box.append(el("h2", null, state.rows.length ? "选一个词" : "没有这个词"));
    box.append(el("p", null, state.rows.length
      ? "左边按出现次数从高到低排列。点一个词，或在上面搜索，就能看到它出现在哪一年的哪道题里。"
      : "换一个拼写，或把虚词、年份、题型的筛选放开。"));
    els.detail.append(box);
    return;
  }

  const hits = hitsFor(word);
  const rank = state.rows.findIndex((row) => row.word === word) + 1;
  const papers = new Set(hits.map((hit) => hit.span.id));
  const byKind = new Map();
  const byYear = new Map();
  hits.forEach((hit) => {
    byKind.set(hit.span.kind, (byKind.get(hit.span.kind) || 0) + 1);
    byYear.set(hit.span.year, (byYear.get(hit.span.year) || 0) + 1);
  });

  const entry = entryOf(word);
  const head = el("div", "headword");
  const title = el("div");
  title.append(el("p", "place", rank ? `当前列表第 ${rank} 名` : ""));
  title.append(el("h2", null, word));
  if (entry && entry.f) title.append(el("p", "phonetic", entry.f));
  const freq = el("div", "freq");
  freq.append(el("b", null, hits.length.toLocaleString("zh-CN")));
  freq.append(el("span", null, `次 · ${papers.size} 套试卷`));
  head.append(title, freq);
  const senses = sensesOf(entry);
  const senseBox = el("div", "senses");
  if (entry && entry.l && entry.l !== word) senseBox.append(el("span", "pill", `原形 ${entry.l}`));
  if (!senses.length) {
    senseBox.append(el("p", "def", "词典里没有这个词形。多半是切分还没对齐，可以在词性里筛「未收录」集中看。"));
  } else {
    senses.forEach((sense) => {
      const row = el("div", "sense");
      row.append(el("span", "pos-tag", sense.p ? (POS_NAME[sense.p] || "其他") : "未标词性"));
      row.append(el("p", "def", sense.z || ""));
      senseBox.append(row);
    });
  }

  const summary = el("div", "summary");
  ["cloze", "reading", "new_type", "translation", "writing"].forEach((kind) => {
    const count = byKind.get(kind);
    if (count) summary.append(el("span", "pill", `${KIND_LABEL[kind]} ${count}`));
  });

  const chart = el("div", "chart");
  const years = [...byYear.keys()].sort((a, b) => a - b);
  const peak = Math.max(...years.map((year) => byYear.get(year)));
  years.forEach((year) => {
    const count = byYear.get(year);
    const col = el("button", "col");
    col.type = "button";
    col.title = `${year} 年出现 ${count} 次，点此跳到这一年的题目`;
    col.setAttribute("data-year", String(year));
    const bar = el("i");
    bar.style.setProperty("--h", `${Math.max(8, Math.round((count / peak) * 64))}px`);
    if (state.flashYear === year) col.classList.add("on");
    col.append(bar, el("em", null, years.length > 12 ? String(year).slice(2) : String(year)));
    chart.append(col);
  });

  const list = el("div", "hits");
  const visible = hits.slice(0, state.shownHits);
  let lastId = "";
  const seenYears = new Set();
  visible.forEach((hit) => {
    if (hit.span.id !== lastId) {
      lastId = hit.span.id;
      const inPaper = hits.filter((item) => item.span.id === hit.span.id).length;
      const firstOfYear = !seenYears.has(hit.span.year);
      const paper = el("div", `paper-head${firstOfYear && state.flashYear === hit.span.year ? " flash" : ""}`);
      if (firstOfYear) {
        paper.id = `jump-${hit.span.year}`;
        seenYears.add(hit.span.year);
      }
      paper.append(el("strong", null, `${hit.span.year} ${hit.span.exam}`));
      paper.append(el("span", null, `这一套 ${inPaper} 次`));
      list.append(paper);
    }
    const card = el("button", `card en-${hit.span.exam}`);
    card.type = "button";
    card.dataset.si = String(hit.si);
    card.append(el("p", "place", `${placeLabel(hit.span)} · 查看题目`));
    const quote = el("p", "snippet");
    const parts = snippet(hit.span.text, hit.start, hit.len);
    quote.append(document.createTextNode(parts.before), el("mark", null, parts.word), document.createTextNode(parts.after));
    card.append(quote);
    list.append(card);
  });

  els.detail.append(head, senseBox, summary, chart, list);
  if (hits.length > visible.length) {
    const more = el("button", "more", `还有 ${hits.length - visible.length} 处，继续看`);
    more.type = "button";
    more.id = "more-hits";
    els.detail.append(more);
  }
  els.detail.append(el("p", "note", "次数按词形统计，大小写算同一个词。所有格会并回原词，比如 jobseeker's 计在 jobseeker 上。点年份柱子会跳到那一年，点一条出处会打开这道题。释义来自 ECDICT 简明英汉。"));
}

function applyFilters() {
  state.rows = computeRows();
  state.maxCount = state.rows.length ? state.rows[0].count : 1;
  const still = state.rows.some((row) => row.word === state.selected);
  if (!still) state.selected = state.rows[0] ? state.rows[0].word : "";
  state.shownHits = PAGE;
  const index = Math.max(0, state.rows.findIndex((row) => row.word === state.selected));
  els.spacer.style.height = `${state.rows.length * ROW}px`;
  els.list.scrollTop = Math.max(0, index * ROW - ROW * 2);
  renderWindow();
  renderDetail();
  writeHash();
  els.clear.hidden = !state.query;
}

function selectWord(word) {
  closeSheet();
  state.selected = word;
  state.shownHits = PAGE;
  renderWindow();
  renderDetail();
  writeHash();
  els.detail.scrollTop = 0;
}

function bindFilters() {
  document.querySelectorAll("#exam-filters button").forEach((button) => {
    button.addEventListener("click", () => {
      state.exam = button.dataset.exam;
      syncPressed("#exam-filters button", "exam", state.exam);
      applyFilters();
    });
  });
  document.querySelectorAll("#kind-filters button").forEach((button) => {
    button.addEventListener("click", () => {
      state.kind = button.dataset.kind;
      syncPressed("#kind-filters button", "kind", state.kind);
      applyFilters();
    });
  });
  document.querySelectorAll("#pos-filters button").forEach((button) => {
    button.addEventListener("click", () => {
      state.pos = button.dataset.pos;
      syncPressed("#pos-filters button", "pos", state.pos);
      applyFilters();
    });
  });
}

function syncPressed(selector, attr, value) {
  document.querySelectorAll(selector).forEach((button) => {
    const on = button.dataset[attr] === value;
    button.classList.toggle("on", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function fillYears() {
  YEARS.forEach((year) => {
    els.from.append(el("option", null, String(year)));
    els.to.append(el("option", null, String(year)));
  });
  els.from.value = String(state.from);
  els.to.value = String(state.to);
}

async function main() {
  readHash();
  fillYears();
  els.q.value = state.query;
  els.hide.checked = state.hideFunction;
  els.clear.hidden = !state.query;
  syncPressed("#exam-filters button", "exam", state.exam);
  syncPressed("#kind-filters button", "kind", state.kind);
  syncPressed("#pos-filters button", "pos", state.pos);
  bindFilters();

  els.detail.append(el("div", "loading", ""));
  els.detail.firstChild.append(el("h2", null, "正在统计词频"), el("p", null, "46 套真题，读完就可以查。"));

  let response;
  let blockResponse;
  let lexResponse;
  try {
    [response, blockResponse, lexResponse] = await Promise.all([
      fetch(siteUrl("/spans.jsonl")),
      fetch(siteUrl("/web/block-questions.json")),
      fetch(siteUrl("/web/lexicon.json")),
    ]);
  } catch (error) {
    response = null;
  }
  if (!response || !response.ok) {
    els.detail.replaceChildren();
    const box = el("div", "empty");
    box.append(el("h2", null, "没有读到题目"));
    box.append(el("p", null, "本地请在 kaoyan-english 目录运行 node server.js，然后打开 http://127.0.0.1:8765/web/ 。不要直接双击这个 html。"));
    els.detail.append(box);
    return;
  }

  const text = await response.text();
  if (lexResponse && lexResponse.ok) {
    const lexicon = await lexResponse.json();
    state.lex = new Map(Object.entries(lexicon));
  }
  indexSpans(text.trim().split("\n"));
  if (blockResponse && blockResponse.ok) {
    const blocks = await blockResponse.json();
    Object.entries(blocks).forEach(([key, value]) => state.questions.set(key, value));
  }
  els.brand.textContent = `1998–2026 · ${state.spans.length.toLocaleString("zh-CN")} 段题目文本 · ${state.postings.size.toLocaleString("zh-CN")} 个词形`;
  applyFilters();
}

els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.rows[0]) selectWord(state.rows[0].word);
});

els.q.addEventListener("input", () => {
  state.query = els.q.value;
  applyFilters();
});

els.clear.addEventListener("click", () => {
  state.query = "";
  els.q.value = "";
  els.q.focus();
  applyFilters();
});

els.hide.addEventListener("change", () => {
  state.hideFunction = els.hide.checked;
  applyFilters();
});

els.from.addEventListener("change", () => {
  state.from = Number(els.from.value);
  if (state.from > state.to) {
    state.to = state.from;
    els.to.value = String(state.to);
  }
  applyFilters();
});

els.to.addEventListener("change", () => {
  state.to = Number(els.to.value);
  if (state.to < state.from) {
    state.from = state.to;
    els.from.value = String(state.from);
  }
  applyFilters();
});

els.list.addEventListener("scroll", () => renderWindow());

els.list.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-word]");
  if (!button) return;
  selectWord(button.dataset.word);
});

els.detail.addEventListener("click", (event) => {
  if (event.target.id === "more-hits") {
    state.shownHits += PAGE;
    const top = els.detail.scrollTop;
    renderDetail();
    els.detail.scrollTop = top;
    return;
  }
  const card = event.target.closest("button[data-si]");
  if (card) {
    openQuestion(Number(card.dataset.si));
    return;
  }
  const col = event.target.closest("button[data-year]");
  if (!col) return;
  jumpToYear(Number(col.dataset.year));
});

function jumpToYear(year) {
  const hits = hitsFor(state.selected);
  const index = hits.findIndex((hit) => hit.span.year === year);
  if (index < 0) return;
  state.shownHits = Math.max(state.shownHits, index + 1);
  state.flashYear = year;
  renderDetail();
  requestAnimationFrame(() => {
    const node = document.getElementById(`jump-${year}`);
    if (!node) return;
    const scroller = els.detail;
    if (scroller.scrollHeight > scroller.clientHeight + 8) {
      const top = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8;
      scroller.scrollTo({ top, behavior: "smooth" });
      return;
    }
    node.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function escapeReg(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function appendHighlighted(parent, text, word) {
  const source = String(text || "");
  if (!word) {
    parent.append(document.createTextNode(source));
    return;
  }
  const re = new RegExp(`\\b${escapeReg(word)}(?:'s)?\\b`, "ig");
  let last = 0;
  let match;
  while ((match = re.exec(source))) {
    parent.append(document.createTextNode(source.slice(last, match.index)));
    parent.append(el("mark", null, match[0]));
    last = match.index + match[0].length;
    if (match.index === re.lastIndex) re.lastIndex += 1;
  }
  parent.append(document.createTextNode(source.slice(last)));
}

const paperCache = new Map();

function findBlock(paper, span) {
  const needle = (span.text || "").replace(/\s+/g, " ").slice(0, 48);
  let fallback = null;
  for (const section of paper.sections || []) {
    if (section.kind !== span.kind) continue;
    for (const block of section.blocks || []) {
      const numbers = (block.questions || []).map((question) => question.number);
      const passage = String(block.passage || "").replace(/\s+/g, " ");
      const passageHit = needle && passage.includes(needle.slice(0, 32));
      if (span.number != null && numbers.includes(span.number) && (passageHit || span.block == null || block.title === span.block || !block.title)) {
        return { section, block };
      }
      if (passageHit) fallback = { section, block };
      if (span.number != null && numbers.includes(span.number) && !fallback) fallback = { section, block };
    }
  }
  return fallback;
}

function closeSheet() {
  const sheet = document.querySelector(".sheet");
  if (sheet) sheet.remove();
}

async function openQuestion(si) {
  const span = state.spans[si];
  if (!span) return;
  closeSheet();
  const sheet = el("div", "sheet");
  const body = el("div", "sheet-body");
  const top = el("div", "sheet-top");
  top.append(el("h2", null, `${span.year} ${span.exam}`));
  const close = el("button", "sheet-close", "关闭");
  close.type = "button";
  close.addEventListener("click", closeSheet);
  top.append(close);
  body.append(top, el("p", "place", "正在打开这道题"));
  sheet.append(body);
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) closeSheet();
  });
  document.body.append(sheet);

  try {
    if (!paperCache.has(span.id)) {
      const response = await fetch(siteUrl(`/papers/${span.id}.json`));
      if (!response.ok) throw new Error("missing paper");
      paperCache.set(span.id, await response.json());
    }
    const found = findBlock(paperCache.get(span.id), span);
    body.replaceChildren(top);
    if (!found) {
      body.append(el("p", "place", placeLabel(span)));
      const passage = el("p", "passage");
      appendHighlighted(passage, span.text, state.selected);
      body.append(passage);
      return;
    }
    const { block } = found;
    body.append(el("p", "place", placeLabel(span)));
    (block.images || []).forEach((src) => {
      const image = document.createElement("img");
      image.className = "q-fig";
      image.alt = "题目配图";
      image.src = siteUrl(`/papers/${src}`);
      body.append(image);
    });
    if (block.passage) {
      const passage = el("div", "passage");
      appendHighlighted(passage, block.passage, state.selected);
      body.append(passage);
    }
    (block.questions || []).forEach((question) => {
      const box = el("div", `q-block${question.number === span.number ? " on" : ""}`);
      const heading = el("p", "place", question.number != null ? `第 ${question.number} 题${question.answer ? ` · 答案 ${question.answer}` : ""}` : "题目");
      box.append(heading);
      if (question.stem) {
        const stem = el("p", "q-stem");
        appendHighlighted(stem, question.stem, state.selected);
        box.append(stem);
      }
      if (question.options) {
        Object.entries(question.options).forEach(([key, value]) => {
          const line = el("p", "q-option");
          line.append(document.createTextNode(`${key}. `));
          appendHighlighted(line, value, state.selected);
          box.append(line);
        });
      }
      body.append(box);
      if (question.number === span.number) {
        requestAnimationFrame(() => box.scrollIntoView({ block: "center" }));
      }
    });
  } catch (error) {
    body.append(el("p", null, "这道题的原文没有打开。"));
  }
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeSheet();
    return;
  }
  if (event.key === "/" && document.activeElement !== els.q) {
    event.preventDefault();
    els.q.focus();
    els.q.select();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  if (document.activeElement !== els.q && document.activeElement !== els.list) return;
  event.preventDefault();
  const index = state.rows.findIndex((row) => row.word === state.selected);
  const next = event.key === "ArrowDown" ? index + 1 : index - 1;
  if (!state.rows[next]) return;
  selectWord(state.rows[next].word);
  const top = next * ROW;
  if (top < els.list.scrollTop || top > els.list.scrollTop + els.list.clientHeight - ROW) {
    els.list.scrollTop = top;
  }
});

main();
