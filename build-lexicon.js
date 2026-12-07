const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const root = __dirname;
const dictDir = path.join(root, "sources", "ecdict");
const outFile = path.join(root, "web", "lexicon.json");

const WORD_RE = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
const CONTRACTIONS = new Set("it's that's there's he's she's what's who's let's here's they're we're you're i'm i've i'd i'll don't doesn't didn't isn't aren't wasn't weren't can't couldn't won't wouldn't shouldn't hasn't haven't hadn't".split(" "));

function walk(dir) {
  const found = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) found.push(...walk(full));
    else found.push(full);
  }
  return found;
}

function collectNeed() {
  const need = new Set();
  const lines = fs.readFileSync(path.join(root, "spans.jsonl"), "utf8").trim().split("\n");
  for (const line of lines) {
    const span = JSON.parse(line);
    if (span.role === "instructions" || span.overlaps_passage || !span.text) continue;
    WORD_RE.lastIndex = 0;
    let match;
    while ((match = WORD_RE.exec(span.text))) {
      const lower = match[0].replace(/[’‘]/g, "'").toLowerCase();
      need.add(lower);
      if (/^[a-z][a-z-]*'s$/.test(lower) && !CONTRACTIONS.has(lower)) need.add(lower.slice(0, -2));
      if (lower.endsWith("'")) need.add(lower.slice(0, -1));
      if (lower.includes("-")) {
        need.add(lower.replace(/-/g, ""));
        lower.split("-").forEach((part) => {
          if (part) need.add(part);
        });
      }
    }
  }
  return need;
}

function parseIfo(file) {
  const info = {};
  fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line) => {
    const split = line.indexOf("=");
    if (split > 0) info[line.slice(0, split)] = line.slice(split + 1);
  });
  return info;
}

const POS_RE = /^(vt|vi|adj|adv|prep|conj|pron|art|num|interj|aux|abbr|pl|ad|int|na|un|n|v|a)\.\s*(.+)$/i;

function clip(text) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= 160) return clean;
  const cut = clean.slice(0, 160);
  const stop = Math.max(cut.lastIndexOf("；"), cut.lastIndexOf("，"), cut.lastIndexOf(";"));
  return `${stop > 40 ? cut.slice(0, stop) : cut}…`;
}

const MORPH = "过去式|过去分词|现在分词|现在时|复数|比较级|最高级|第三人称|单数";

function contentLines(plain) {
  return plain.split(/\n/).map((line) => line.trim()).filter((line) => {
    if (!line || line.startsWith("*")) return false;
    if (line.startsWith("[时态]") || line.startsWith("[原型]") || line.startsWith("[级别]")) return false;
    if (/^\([^)]*\)$/.test(line)) return false;
    if (/^-[A-Za-z0-9]+$/.test(line)) return false;
    return true;
  });
}

function stripMorphParens(text) {
  return text
    .replace(new RegExp(`（\\s*[A-Za-z][^）]{0,40}的(?:${MORPH})[^）]{0,12}）`, "g"), "")
    .replace(new RegExp(`\\(\\s*[A-Za-z][^)]{0,40}的(?:${MORPH})[^)]{0,12}\\)`, "g"), "")
    .replace(/\s+/g, " ")
    .replace(/^[；;，,\s]+|[；;，,\s]+$/g, "")
    .replace(/；{2,}/g, "；")
    .trim();
}

function parseArticle(text, word) {
  const plain = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  const phonetic = (plain.match(/\*\[([^\]]+)\]/) || [])[1] || "";
  const pairs = [];
  const technicalPairs = [];
  const notes = [];
  const technical = [];
  contentLines(plain).forEach((line) => {
    const tagged = /^\[[^\]]{1,12}\]/.test(line);
    const body = line.replace(/^\[[^\]]{1,12}\]\s*/, "").trim();
    const match = body.match(POS_RE);
    if (!match) {
      if (!body) return;
      if (tagged) technical.push(body);
      else notes.push(body);
      return;
    }
    const code = normalizePos(match[1]);
    const raw = match[2].trim();
    const senseTechnical = tagged || /^\[[^\]]{1,12}\]/.test(raw);
    const gloss = cleanGloss(raw.replace(/^\[[^\]]{1,12}\]\s*/, ""));
    if (!gloss) return;
    if (senseTechnical || !code) {
      if (code) technicalPairs.push({ p: code, z: gloss });
      else technical.push(gloss);
      return;
    }
    pairs.push({ p: code, z: gloss });
  });
  let senses = groupSenses(pairs);
  if (!senses.length) senses = groupSenses(technicalPairs);
  const equals = notes.filter((line) => line.startsWith("(="));
  if (equals.length && senses.length) senses[0].z = clip(`${equals.join("；")}；${senses[0].z}`);
  if (!senses.length) {
    const loose = (notes.length ? notes : technical).map(cleanGloss).filter(Boolean);
    if (loose.length) senses = [{ p: "", z: clip(loose.join("；")) }];
  }
  const pos = [...new Set(senses.map((sense) => sense.p).filter(Boolean))];
  const z = senses.map((sense) => sense.z).filter(Boolean).join("；");
  const item = { p: pos, z, s: senses };
  if (phonetic) item.f = `/${phonetic.trim()}/`;
  const lemma = extractLemma(plain, word);
  if (lemma) item.l = lemma;
  return item;
}

function cleanGloss(text) {
  return stripMorphParens(String(text || ""))
    .replace(/^(?:(?:n|vt|vi|v|adj|adv|ad|a|prep|conj|pron|art|num|interj|int|aux|abbr|pl|na|un)\.\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function groupSenses(pairs) {
  const senses = [];
  pairs.forEach((pair) => {
    if (!pair.z) return;
    const prev = senses[senses.length - 1];
    if (prev && prev.p === pair.p) prev.z = clip(`${prev.z}；${pair.z}`);
    else senses.push({ p: pair.p, z: clip(pair.z) });
  });
  return senses;
}

function toSenses(codes, text) {
  const list = codes && codes.length ? codes : [];
  const parts = String(text || "").split("；").map((part) => part.trim()).filter(Boolean);
  if (!list.length) return parts.length ? [{ p: "", z: parts.join("；") }] : [];
  if (parts.length === list.length) return list.map((code, index) => ({ p: code, z: parts[index] }));
  if (list.length === 1) return [{ p: list[0], z: parts.join("；") }];
  return list.map((code) => ({ p: code, z: parts.join("；") }));
}

function normalizeToken(token) {
  return token.replace(/[’‘]/g, "'").toLowerCase();
}

function extractLemma(plain, word) {
  const full = plain.match(/是\s+([A-Za-z][A-Za-z'’-]*)\s+的/);
  if (full) {
    const lemma = normalizeToken(full[1]);
    if (lemma && lemma !== word) return lemma;
  }
  if (!new RegExp(`的(?:${MORPH})`).test(plain)) return "";
  const short = plain.match(/\[原型\]\s*([A-Za-z][A-Za-z'’-]*)\s*$/m);
  if (short) {
    const lemma = normalizeToken(short[1]);
    if (lemma && lemma !== word) return lemma;
  }
  const lead = plain.match(new RegExp(`(?:^|\\n)\\s*([A-Za-z][A-Za-z'’-]*)的(?:${MORPH})`));
  if (!lead) return "";
  const lemma = normalizeToken(lead[1]);
  if (!lemma || lemma === word) return "";
  return lemma;
}

function normalizePos(token) {
  const value = token.toLowerCase();
  if (value === "n" || value === "pl" || value === "na" || value === "un") return "n";
  if (value === "v" || value === "vi" || value === "vt" || value === "aux") return "v";
  if (value === "a" || value === "adj") return "j";
  if (value === "ad" || value === "adv") return "r";
  if (value === "prep") return "i";
  if (value === "conj") return "c";
  if (value === "pron") return "p";
  if (value === "art") return "d";
  if (value === "num") return "m";
  if (value === "int" || value === "interj") return "u";
  if (value === "abbr") return "x";
  return "";
}

function isMorphNote(text) {
  const compact = String(text || "").replace(/\s/g, "");
  if (!compact || compact.length >= 48) return false;
  return new RegExp(`^[a-z][a-z'’-]*的(?:${MORPH})`, "i").test(compact);
}

function openDict() {
  const files = walk(dictDir);
  const ifo = files.find((file) => file.endsWith(".ifo"));
  const idx = files.find((file) => file.endsWith(".idx"));
  let dict = files.find((file) => file.endsWith(".dict"));
  const dz = files.find((file) => file.endsWith(".dict.dz"));
  if (!ifo || !idx || (!dict && !dz)) {
    throw new Error(`在 ${dictDir} 里没有找到 StarDict 文件`);
  }
  if (!dict && dz) {
    dict = dz.slice(0, -3);
    if (!fs.existsSync(dict)) {
      fs.writeFileSync(dict, zlib.gunzipSync(fs.readFileSync(dz)));
    }
  }
  const info = parseIfo(ifo);
  return {
    wide: info.idxoffsetbits === "64",
    index: fs.readFileSync(idx),
    dict,
  };
}

function locateWords(pack, need) {
  const found = new Map();
  let cursor = 0;
  const { index, wide } = pack;
  while (cursor < index.length) {
    const end = index.indexOf(0, cursor);
    if (end < 0) break;
    const word = index.toString("utf8", cursor, end).toLowerCase();
    cursor = end + 1;
    const offset = wide ? Number(index.readBigUInt64BE(cursor)) : index.readUInt32BE(cursor);
    const size = index.readUInt32BE(cursor + (wide ? 8 : 4));
    cursor += wide ? 12 : 8;
    if (need.has(word)) found.set(word, { offset, size });
  }
  return found;
}

function readWords(pack, found) {
  const fd = fs.openSync(pack.dict, "r");
  const lexicon = {};
  found.forEach((place, word) => {
    const buffer = Buffer.alloc(place.size);
    fs.readSync(fd, buffer, 0, place.size, place.offset);
    const article = parseArticle(buffer.toString("utf8"), word);
    if (!article.z && !article.p.length && !article.l) return;
    const item = { p: article.p, z: article.z, s: article.s || [] };
    if (article.f) item.f = article.f;
    if (article.l) item.l = article.l;
    lexicon[word] = item;
  });
  fs.closeSync(fd);
  return lexicon;
}

function inheritLemmas(lexicon) {
  Object.values(lexicon).forEach((item) => {
    if (!item.l || !lexicon[item.l]) return;
    const lemma = lexicon[item.l];
    const own = (item.s || []).filter((sense) => sense.p);
    if (isMorphNote(item.z) && lemma.s && lemma.s.length) {
      item.s = lemma.s.map((sense) => ({ p: sense.p, z: sense.z }));
    } else if (!own.length && lemma.p && lemma.p[0] && item.z && !isMorphNote(item.z)) {
      item.s = [{ p: lemma.p[0], z: item.z }];
    } else if (!own.length && lemma.s && lemma.s.length) {
      item.s = lemma.s.map((sense) => ({ p: sense.p, z: sense.z }));
    }
    if (item.s && item.s.length) {
      item.p = [...new Set(item.s.map((sense) => sense.p).filter(Boolean))];
      if (!item.z) item.z = item.s.map((sense) => sense.z).filter(Boolean).join("；");
    }
  });
}

function loadEntries(need) {
  const pack = openDict();
  const lexicon = readWords(pack, locateWords(pack, need));
  for (let round = 0; round < 2; round += 1) {
    const extra = new Set();
    Object.values(lexicon).forEach((item) => {
      if (item.l && !lexicon[item.l]) extra.add(item.l);
    });
    if (!extra.size) break;
    Object.assign(lexicon, readWords(pack, locateWords(pack, extra)));
  }
  for (let pass = 0; pass < 3; pass += 1) inheritLemmas(lexicon);
  Object.entries(lexicon).forEach(([word, item]) => {
    if (item.z && /^-?\d+$/.test(String(item.z).trim())) item.z = "";
    if ((!item.p || !item.p.length) && item.z) {
      const first = item.z.split("；")[0].trim();
      let guess = "";
      if (/ly$/.test(word) && word.length > 4) guess = "r";
      else if (/的$/.test(first)) guess = "j";
      if (guess) {
        item.p = [guess];
        item.s = [{ p: guess, z: item.z }];
      }
    }
    if ((!item.p || !item.p.length) && !item.z) delete lexicon[word];
  });
  return lexicon;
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

function audit(lexicon) {
  const has = (word) => Boolean(lexicon[word]);
  function segmentPlain(word) {
    if (!word || word.length < 6 || has(word) || word.includes("-") || word.includes("'")) return null;
    const best = Array(word.length + 1).fill(null);
    best[0] = [];
    for (let i = 0; i < word.length; i += 1) {
      if (!best[i]) continue;
      for (let j = i + 2; j <= word.length; j += 1) {
        const part = word.slice(i, j);
        if (part.length < 3 && !GLUE_WORDS.has(part)) continue;
        if (PREFIXES.has(part) || SPLIT_SKIP.has(part) || !has(part)) continue;
        const next = best[i].concat(part);
        if (betterSplit(next, best[j])) best[j] = next;
      }
    }
    if (!best[word.length] || best[word.length].length < 2) return null;
    return best[word.length];
  }
  function knownPiece(part) {
    return has(part) || GLUE_WORDS.has(part);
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
      if (stem.length < 3 || !has(suffix)) continue;
      const compound = `${previous}-${stem}`;
      if (has(compound)) return [compound, suffix];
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
    if (CONTRACTIONS.has(lower)) return [lower];
    let word = lower;
    if (/^[a-z][a-z-]*'s$/.test(word)) word = word.slice(0, -2);
    else if (word.endsWith("'")) word = word.slice(0, -1);
    if (word.length < 2 && word !== "a" && word !== "i") return [];
    if (has(word)) return [word];
    const brokenName = splitApostrophe(word);
    if (brokenName) return brokenName;
    if (word.includes("-")) {
      const parts = hyphenParts(word);
      if (parts) return parts;
      const closed = word.replace(/-/g, "");
      if (closed !== word && has(closed)) return [closed];
      return [word];
    }
    const mixed = raw !== lower;
    if (mixed) {
      const camel = camelParts(raw);
      if (camel) return camel;
    }
    const broken = segmentPlain(word);
    const usable = broken && (!mixed || word.length >= 16 || broken.length >= 3) ? broken : null;
    if (usable) return usable;
    return [word];
  }
  const lines = fs.readFileSync(path.join(root, "spans.jsonl"), "utf8").trim().split("\n");
  const counts = new Map();
  const rawCounts = new Map();
  lines.forEach((line) => {
    const span = JSON.parse(line);
    if (span.role === "instructions" || span.overlaps_passage || !span.text) return;
    WORD_RE.lastIndex = 0;
    let match;
    while ((match = WORD_RE.exec(span.text))) {
      const surface = match[0].replace(/[’‘]/g, "'").toLowerCase();
      const pieces = piecesOf(match[0]);
      rawCounts.set(surface, (rawCounts.get(surface) || 0) + 1);
      pieces.forEach((piece) => counts.set(piece, (counts.get(piece) || 0) + 1));
      if (pieces.length !== 1 || pieces[0] !== surface) {
        const key = `${surface} => ${pieces.join("+")}`;
        rawCounts.set(`split:${key}`, (rawCounts.get(`split:${key}`) || 0) + 1);
      }
    }
  });
  const missing = [...counts.entries()].filter(([word, count]) => count >= 3 && !has(word));
  missing.sort((a, b) => b[1] - a[1]);
  const splits = [...rawCounts.entries()].filter(([key]) => key.startsWith("split:"));
  splits.sort((a, b) => b[1] - a[1]);
  const segmented = splits.filter(([key]) => key.includes("+") || !/=> [a-z][a-z-]*$/.test(key.slice(6)) && key.includes("=>") && !key.endsWith("=> "));
  const glued = splits.filter(([key]) => {
    const body = key.slice(6);
    if (body.endsWith("=> ")) return false;
    if (/^[a-z]'s => /.test(body)) return false;
    if (/^[a-z][a-z-]*'s => [a-z][a-z-]+$/.test(body)) return false;
    return body.includes("+") || body.includes("=>");
  });
  console.log("unmatched>=3", missing.length);
  missing.slice(0, 25).forEach(([word, count]) => console.log("  miss", count, word));
  console.log("segmented", glued.length);
  glued.slice(0, 50).forEach(([key, count]) => console.log("  cut", count, key.slice(6)));
  ["jobseeker's", "humanjobs", "Parkrun", "Seehorn", "numberof", "earlydeathsof", "smokersin", "online", "internet", "bio-economy", "job-searching", "day-jobs"].forEach((word) => {
    console.log("watch", word, "=>", piecesOf(word).join("+"));
  });
}

function main() {
  const need = collectNeed();
  console.log("need", need.size);
  const lexicon = loadEntries(need);
  const fallback = {
    "we're": { p: ["v"], z: "我们是", l: "be" },
    "we'll": { p: ["v"], z: "我们将", l: "will" },
    "i'm": { p: ["v"], z: "我是", l: "be" },
    "i've": { p: ["v"], z: "我已经", l: "have" },
    "i'll": { p: ["v"], z: "我将", l: "will" },
    "i'd": { p: ["v"], z: "我会；我已经" },
    "it's": { p: ["v"], z: "它是", l: "be" },
    "that's": { p: ["v"], z: "那是", l: "be" },
    "there's": { p: ["v"], z: "有", l: "be" },
    "he's": { p: ["v"], z: "他是", l: "be" },
    "she's": { p: ["v"], z: "她是", l: "be" },
    "they're": { p: ["v"], z: "他们是", l: "be" },
    "you're": { p: ["v"], z: "你是", l: "be" },
    "what's": { p: ["v"], z: "是什么", l: "be" },
    "who's": { p: ["v"], z: "是谁", l: "be" },
    "let's": { p: ["v"], z: "让我们", l: "let" },
    "here's": { p: ["v"], z: "这是", l: "be" },
  };
  Object.entries(fallback).forEach(([word, item]) => {
    if (!lexicon[word] && need.has(word)) lexicon[word] = item;
  });
  const sense = {
    gdp: { p: ["n"], z: "国内生产总值" },
    affordable: { p: ["j"], z: "负担得起的，付得起的" },
    unjustified: { p: ["j"], z: "不正当的，无理由的" },
    online: { p: ["j"], z: "在线的，联机的" },
    internet: { p: ["n"], z: "互联网，因特网" },
    broadband: { p: ["n"] },
    download: { p: ["v", "n"], z: "下载" },
    upload: { p: ["v", "n"], z: "上传" },
    jobcentre: { p: ["n"] },
    "day-jobs": { p: ["n"] },
    "job-hunting": { p: ["n"] },
    cyberspace: { p: ["n"], z: "网络空间" },
    said: { p: ["v"], z: "说，说道", l: "say" },
    made: { p: ["v"], z: "做，制造，使得", l: "make" },
    saw: { p: ["v"], z: "看见，看到", l: "see" },
    felt: { p: ["v"], z: "感觉，觉得", l: "feel" },
    sat: { p: ["v"], z: "坐", l: "sit" },
    paid: { p: ["v"], z: "付款，支付", l: "pay" },
    lost: { p: ["v", "j"], z: "失去，丢失；迷路的", l: "lose" },
    thought: { p: ["v", "n"], z: "想，认为；想法", l: "think" },
    spoke: { p: ["v"], z: "说话", l: "speak" },
    meant: { p: ["v"], z: "意思是，打算", l: "mean" },
    led: { p: ["v"], z: "带领，导致", l: "lead" },
    ran: { p: ["v"], z: "跑，经营", l: "run" },
    kept: { p: ["v", "n"] },
    held: { p: ["v", "n"] },
    done: { p: ["v"], z: "做，完成", l: "do" },
    gone: { p: ["v"], z: "去，离开", l: "go" },
    given: { p: ["v"], z: "给，给予", l: "give" },
    straitford: { p: ["n"], z: "斯特雷特福德公司，一家私营情报分析公司" },
    radesky: { p: ["n"], z: "拉德斯基，研究儿童与电子产品的学者 Jenny Radesky" },
    schwitzgebel: { p: ["n"], z: "施维茨格贝尔，哲学家 Eric Schwitzgebel" },
    koziatek: { p: ["n"], z: "科齐亚特克，美国中学教师 Stephen Koziatek" },
    kotharkar: { p: ["n"], z: "科塔卡尔，城市规划学者" },
    oosten: { p: ["n"], z: "奥斯滕，高分子化学家 Thea van Oosten" },
    parkrun: { p: ["n"], z: "公园跑，每周举办的五公里群众跑步活动" },
    pavlopetri: { p: ["n"], z: "帕夫洛佩特里，希腊一处史前海滨聚落遗址" },
    sbore: { p: ["n"], z: "统计审稿编委会，SBoRE 的缩写" },
    tronick: { p: ["n"], z: "特罗尼克，发展心理学家 Ed Tronick" },
    "anti-happy": { p: ["j"], z: "反快乐的" },
    eeob: { p: ["n"], z: "艾森豪威尔行政办公楼" },
    wunderlist: { p: ["n"], z: "奇妙清单，一款任务管理应用" },
    confor: { p: ["n"], z: "英国林业与木材贸易协会" },
    tipflation: { p: ["n"], z: "小费膨胀，小费比例被不断抬高" },
    careersite: { p: ["n"], z: "CareerSite，一家求职网站" },
    simonsohn: { p: ["n"], z: "西蒙松，行为研究学者 Uri Simonsohn" },
    graddol: { p: ["n"], z: "格拉多尔，语言研究者 David Graddol" },
    desombre: { p: ["n"], z: "德松布尔，韦尔斯利学院教授 Elizabeth DeSombre" },
    "sci-hub": { p: ["n"], z: "科学枢纽，一个汇总付费论文的网站" },
    ulez: { p: ["n"], z: "超低排放区，伦敦限制高排放汽车的区域" },
    unretirees: { p: ["n"], z: "退而不休者，退休后仍在工作或准备继续工作的人" },
  };
  Object.entries(sense).forEach(([word, item]) => {
    if (!need.has(word) && !lexicon[word]) return;
    const prev = lexicon[word] || { p: [], z: "", s: [] };
    const next = Object.assign({}, prev, item);
    if (item.p && !item.z && prev.s && prev.s.length) {
      const byCode = new Map(prev.s.map((row) => [row.p, row.z]));
      next.s = item.p.map((code) => ({ p: code, z: byCode.get(code) || prev.z || "" }));
      next.z = next.s.map((row) => row.z).filter(Boolean).join("；");
    } else if (item.p || item.z) {
      next.s = toSenses(next.p, next.z);
    }
    lexicon[word] = next;
  });
  fs.writeFileSync(outFile, JSON.stringify(lexicon));
  const samples = ["public", "people", "job", "said", "compensate", "straitford", "parkrun", "sbore", "tipflation"];
  samples.forEach((word) => {
    console.log(word, JSON.stringify(lexicon[word] || null));
  });
  const withPos = Object.values(lexicon).filter((item) => item.p && item.p.length).length;
  console.log("lexicon", Object.keys(lexicon).length, "withPos", withPos, "bytes", fs.statSync(outFile).size);
  audit(lexicon);
}

main();
