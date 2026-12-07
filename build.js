const fs = require("fs");
const path = require("path");

const root = __dirname;
const structuredRoot = path.join(root, "sources", "structured-kaoyan-english-main", "data");
const outDir = path.join(root, "papers");
const imageDir = path.join(outDir, "images");

const KIND = {
  cloze: "cloze",
  reading: "reading",
  gap_fill: "new_type",
  heading_matching: "new_type",
  ordering: "new_type",
  matching: "new_type",
  translation: "translation",
  translation_full: "translation",
  translation_sentences: "translation",
  writing: "writing",
};

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function stripGluedHeading(text) {
  if (!text) return text;
  return text.replace(/^Text\s+\d+\s+/, "");
}

function asText(value) {
  if (value == null) return null;
  if (typeof value === "string") {
    const text = value.replace(/\r\n/g, "\n").trim();
    return text || null;
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (item && typeof item.en === "string") return item.en.trim();
        return "";
      })
      .filter(Boolean);
    return parts.length ? parts.join("\n\n") : null;
  }
  return null;
}

function normalizeOptions(options) {
  if (!options) return null;
  if (Array.isArray(options)) {
    if (!options.length) return null;
    if (options.every((item) => item && typeof item === "object" && item.key && item.text != null)) {
      const out = {};
      for (const item of options) out[String(item.key).trim()] = String(item.text).trim();
      return Object.keys(out).length ? out : null;
    }
    if (options.every((item) => typeof item === "string" && /^[A-H]$/.test(item.trim()))) return null;
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const out = {};
    options.forEach((text, index) => {
      out[letters[index]] = String(text).trim();
    });
    return out;
  }
  if (typeof options === "object") {
    const out = {};
    for (const [key, value] of Object.entries(options)) {
      if (value == null) continue;
      out[key] = String(value).trim();
    }
    return Object.keys(out).length ? out : null;
  }
  return null;
}

function choiceAnswer(answer) {
  if (answer == null) return null;
  const text = String(answer).trim();
  if (/^[A-H]$/i.test(text) || /^[TF]$/i.test(text)) return text.toUpperCase();
  return null;
}

function inferKind(sectionTitle, subtype) {
  if (KIND[subtype]) return KIND[subtype];
  const title = sectionTitle || "";
  if (/Writing|写作/i.test(title)) return "writing";
  if (/Translation|翻译/i.test(title)) return "translation";
  if (/Part B|新题型/i.test(title)) return "new_type";
  if (/Cloze|Use of English|完形/i.test(title)) return "cloze";
  return "reading";
}

function copyImages(paperDir, paperId, images) {
  if (!Array.isArray(images) || !images.length) return { files: [], missing: [] };
  const destDir = path.join(imageDir, paperId);
  const files = [];
  const missing = [];
  for (const rel of images) {
    const src = path.join(paperDir, rel);
    if (!fs.existsSync(src)) {
      missing.push(rel);
      continue;
    }
    fs.mkdirSync(destDir, { recursive: true });
    const base = path.basename(rel);
    fs.copyFileSync(src, path.join(destDir, base));
    files.push(`images/${paperId}/${base}`);
  }
  return { files, missing };
}

function pushSpan(spans, base, extra) {
  if (!extra.text) return;
  spans.push({ ...base, ...extra, text: extra.text });
}

function blockSpans(spans, paper, section, block) {
  const base = {
    id: paper.id,
    year: paper.year,
    exam: paper.exam,
    kind: section.kind,
    subtype: block.subtype || section.subtype,
    section: section.title,
    block: block.title || null,
  };
  pushSpan(spans, base, { role: "passage", number: null, option: null, overlaps_passage: false, text: block.passage });
  if (block.options) {
    for (const [option, text] of Object.entries(block.options)) {
      pushSpan(spans, base, {
        role: "shared_option",
        number: null,
        option,
        overlaps_passage: false,
        text,
      });
    }
  }
  for (const question of block.questions) {
    const role = section.kind === "writing" ? "prompt" : "stem";
    const overlaps = section.kind === "translation" && Boolean(block.passage && question.stem);
    pushSpan(spans, base, {
      role,
      number: question.number,
      option: null,
      overlaps_passage: overlaps,
      text: question.stem,
    });
    if (question.options) {
      for (const [option, text] of Object.entries(question.options)) {
        pushSpan(spans, base, {
          role: "option",
          number: question.number,
          option,
          overlaps_passage: false,
          text,
        });
      }
    }
  }
}

function convertStructured(dirName) {
  const paperDir = path.join(structuredRoot, dirName);
  const source = readJson(path.join(paperDir, `${dirName}.json`));
  const paper = {
    id: dirName,
    year: source.year,
    exam: source.exam,
    source: "structured-kaoyan-english",
    sections: [],
  };
  const missingImages = [];
  let questionCount = 0;

  for (const section of source.sections || []) {
    const blocks = [];
    for (const group of section.groups || []) {
      const subtype = group.type || null;
      const kind = inferKind(section.title, subtype);
      const copied = copyImages(paperDir, paper.id, group.images);
      missingImages.push(...copied.missing);
      const questions = (group.questions || []).map((question) => {
        questionCount += 1;
        const item = {
          number: question.number,
          stem: asText(question.stem),
          options: normalizeOptions(question.options),
          answer: choiceAnswer(question.answer),
        };
        if (question.score != null) item.score = question.score;
        if (kind === "translation") {
          const reference = choiceAnswer(question.answer) ? null : asText(question.answer);
          if (reference) item.reference = reference;
        }
        return item;
      });
      const block = {
        subtype,
        title: group.title || null,
        passage: stripGluedHeading(asText(group.passage)),
        options: normalizeOptions(group.options),
        questions,
      };
      if (Array.isArray(group.order)) block.order = group.order;
      if (copied.files.length) block.images = copied.files;
      blocks.push(block);
    }
    const first = blocks[0];
    paper.sections.push({
      kind: inferKind(section.title, first && first.subtype),
      title: section.title || null,
      instructions: asText(section.instructions),
      score: section.score == null ? null : section.score,
      blocks,
    });
  }

  return { paper, questionCount, missingImages };
}

function hubSubtype(section) {
  const title = section.title || "";
  if (section.kind === "newtype") {
    if (/排序/.test(title)) return "ordering";
    if (/小标题|标题/.test(title)) return "heading_matching";
    if (/匹配/.test(title)) return "matching";
    if (/七选五|选句/.test(title)) return "gap_fill";
    return "new_type";
  }
  if (section.kind === "translation") return "translation";
  return section.kind;
}

const CHARTS = {
  "2026-1": [
    "图表文字：",
    "完全接受 39.3%",
    "不接受 27.9%",
    "部分接受 32.8%",
    "安全 46.3%",
    "价格 24.9%",
    "便利 10.7%",
    "标题：一项关于养老机器人的消费者接受度和首要关注点的调查",
  ].join("\n"),
  "2026-2": [
    "图表文字：",
    "满足好奇心 54.6%",
    "促进观察力 54.5%",
    "强身健体 37.2%",
    "增强亲子互动 33.2%",
    "标题：某项关于儿童户外活动看法的调查",
  ].join("\n"),
};

function loadHub(file) {
  const raw = fs.readFileSync(file, "utf8");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  return JSON.parse(raw.slice(start, end + 1));
}

function convertHub(file, id, exam) {
  const source = loadHub(file);
  const paper = {
    id,
    year: 2026,
    exam,
    source: "kaoyan-hub",
    sections: [],
  };
  let questionCount = 0;

  for (const section of source.sections) {
    if (section.kind === "writing") {
      const blocks = (section.parts || []).map((part) => {
        questionCount += 1;
        const lines = (part.direction || []).map((line) => String(line).trim()).filter(Boolean);
        const numberMatch = lines[0] && lines[0].match(/^(\d+)\./);
        let stem = lines.join("\n");
        if (/图表|chart/i.test(stem) && CHARTS[id]) {
          stem = `${stem}\n\n${CHARTS[id]}`;
        }
        return {
          subtype: "writing",
          title: part.label || null,
          passage: null,
          options: null,
          questions: [
            {
              number: numberMatch ? Number(numberMatch[1]) : null,
              stem,
              options: null,
              answer: null,
              score: part.points,
            },
          ],
        };
      });
      paper.sections.push({
        kind: "writing",
        title: section.title || "写作",
        instructions: null,
        score: section.points == null ? null : section.points,
        blocks,
      });
      continue;
    }

    const subtype = hubSubtype(section);
    const kind = KIND[subtype] || inferKind(section.title, subtype);
    const passage = asText(section.paras);
    const passageZh = Array.isArray(section.paras)
      ? section.paras.map((item) => (item && item.zh ? item.zh.trim() : "")).filter(Boolean).join("\n\n")
      : null;
    const questions = (section.questions || []).map((question) => {
      questionCount += 1;
      const item = {
        number: question.n,
        stem: asText(question.stem),
        options: normalizeOptions(question.options),
        answer: choiceAnswer(question.answer),
      };
      if (kind === "translation" && question.ref) item.reference = asText(question.ref);
      return item;
    });
    const block = {
      subtype,
      title: section.title || null,
      passage,
      options: normalizeOptions(section.items),
      questions,
    };
    if (passageZh) block.passage_zh = passageZh;
    if (section.source) block.source_note = section.source;
    const previous = paper.sections[paper.sections.length - 1];
    if (previous && previous.kind === "reading" && kind === "reading") {
      previous.blocks.push(block);
      previous.score = (previous.score || 0) + (section.points || 0);
      continue;
    }
    paper.sections.push({
      kind,
      title: kind === "reading" ? "阅读理解 Part A" : section.title || null,
      instructions: asText(section.direction),
      score: section.points == null ? null : section.points,
      blocks: [block],
    });
  }

  return { paper, questionCount, missingImages: [] };
}

function countQuestions(paper) {
  let count = 0;
  for (const section of paper.sections) {
    for (const block of section.blocks) count += block.questions.length;
  }
  return count;
}

function writeBlockQuestions(papers) {
  const grouped = new Map();
  for (const paper of papers) {
    for (const section of paper.sections) {
      for (const block of section.blocks) {
        const key = `${paper.id}|${section.kind}|${block.title || ""}`;
        const numbers = [...new Set(block.questions.map((question) => question.number).filter((number) => number != null))].sort((a, b) => a - b);
        const hint = (block.passage || "").replace(/\s+/g, " ").slice(0, 80);
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push({ numbers, hint });
      }
    }
  }
  const out = {};
  grouped.forEach((items, key) => {
    out[key] = items.length === 1 ? items[0].numbers : items;
  });
  fs.writeFileSync(path.join(root, "web", "block-questions.json"), JSON.stringify(out));
}

function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const built = [];
  const spans = [];
  const missingImages = [];

  const dirs = fs
    .readdirSync(structuredRoot)
    .filter((name) => fs.existsSync(path.join(structuredRoot, name, `${name}.json`)))
    .sort();

  for (const dirName of dirs) {
    built.push(convertStructured(dirName));
  }
  built.push(convertHub(path.join(root, "sources", "kaoyan-hub", "2026-y1.js"), "2026-1", "英语一"));
  built.push(convertHub(path.join(root, "sources", "kaoyan-hub", "2026-y2.js"), "2026-2", "英语二"));

  const examOrder = { 英语: 0, 英语一: 1, 英语二: 2 };
  built.sort((a, b) => a.paper.year - b.paper.year || examOrder[a.paper.exam] - examOrder[b.paper.exam] || a.paper.id.localeCompare(b.paper.id));

  const indexPapers = [];
  const byExam = {};
  const byKind = {};
  const byYear = {};

  for (const item of built) {
    const { paper } = item;
    if (countQuestions(paper) !== item.questionCount) {
      throw new Error(`${paper.id} question count mismatch`);
    }
    missingImages.push(...item.missingImages.map((rel) => `${paper.id}:${rel}`));
    fs.writeFileSync(path.join(outDir, `${paper.id}.json`), `${JSON.stringify(paper, null, 2)}\n`, "utf8");

    let paperQuestions = 0;
    for (const section of paper.sections) {
      byKind[section.kind] = byKind[section.kind] || { sections: 0, questions: 0 };
      byKind[section.kind].sections += 1;
      for (const block of section.blocks) {
        byKind[section.kind].questions += block.questions.length;
        paperQuestions += block.questions.length;
        blockSpans(spans, paper, section, block);
      }
      if (section.instructions) {
        const first = section.blocks[0] || {};
        pushSpan(spans, {
          id: paper.id,
          year: paper.year,
          exam: paper.exam,
          kind: section.kind,
          subtype: first.subtype || null,
          section: section.title,
          block: null,
        }, {
          role: "instructions",
          number: null,
          option: null,
          overlaps_passage: false,
          text: section.instructions,
        });
      }
    }

    byExam[paper.exam] = (byExam[paper.exam] || 0) + 1;
    byYear[paper.year] = byYear[paper.year] || [];
    byYear[paper.year].push(paper.id);
    indexPapers.push({
      id: paper.id,
      year: paper.year,
      exam: paper.exam,
      file: `papers/${paper.id}.json`,
      questions: paperQuestions,
      source: paper.source,
    });
  }

  const spanText = spans.map((span) => JSON.stringify(span)).join("\n") + "\n";
  fs.writeFileSync(path.join(root, "spans.jsonl"), spanText, "utf8");

  const index = {
    papers: indexPapers.length,
    questions: indexPapers.reduce((sum, paper) => sum + paper.questions, 0),
    spans: spans.length,
    by_exam: byExam,
    by_year: byYear,
    by_kind: byKind,
    span_roles: ["passage", "stem", "option", "shared_option", "prompt", "instructions"],
    files: {
      papers: "papers/*.json",
      spans: "spans.jsonl",
      images: "papers/images/",
    },
    notes: [
      "1998-2009 每年一套，字段 exam 为英语。2010 起分成英语一和英语二。",
      "papers 里是题目、选项、短答案。翻译题的中文参考译文在 reference。作文范文和逐题解析留在 sources，没有写进题目文本。",
      "spans.jsonl 每行是一段可统计的英文。role 为 instructions 的是每套卷重复的答题说明。翻译划线句的 stem 与 passage 重叠时，overlaps_passage 为 true。",
      "2026 两套来自 kaoyan-hub。大作文图中的中文标签和百分比来自 Echo 仓库的卷面转写。",
    ],
    missing_images: missingImages,
    list: indexPapers,
  };
  fs.writeFileSync(path.join(root, "index.json"), `${JSON.stringify(index, null, 2)}\n`, "utf8");
  writeBlockQuestions(built.map((item) => item.paper));

  console.log(JSON.stringify({
    papers: index.papers,
    questions: index.questions,
    spans: index.spans,
    by_exam: byExam,
    by_kind: byKind,
    missing_images: missingImages.length,
  }, null, 2));
}

main();
