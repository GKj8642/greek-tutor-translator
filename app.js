import Anthropic from "./vendor/anthropic-sdk.js";

// ---------- settings ----------
const LS = {
  get: (k, d) => { const v = localStorage.getItem("gt." + k); return v === null ? d : JSON.parse(v); },
  set: (k, v) => localStorage.setItem("gt." + k, JSON.stringify(v)),
};
const settings = {
  apiKey: LS.get("apiKey", ""),
  model: LS.get("model", "claude-haiku-5-5"),
  smartModel: LS.get("smartModel", "claude-sonnet-5-5"),
  noteStyle: LS.get("noteStyle", "plain"),   // plain = no grammar jargon; grammar = with terms
  kbd: LS.get("kbd", ""),                    // in-app keyboard: "" (system) | "el" | "he" | "en"   // grammar notes + follow-up questions
  gender: LS.get("gender", "male"),
  voice: LS.get("voice", ""),
  rate: LS.get("rate", 0.85),
  autoSpeak: LS.get("autoSpeak", false),
};
const saveSettings = () => Object.entries(settings).forEach(([k, v]) => LS.set(k, v));

const $ = (id) => document.getElementById(id);
const els = {
  input: $("input"), mode: $("mode"), go: $("btnGo"), paste: $("btnPaste"),
  output: $("output"), chatBox: $("chatBox"), followup: $("followup"), ask: $("btnAsk"),
};

// ---------- prompt ----------
function systemPrompt() {
  const g = settings.gender === "female" ? "female" : "male";
  return `You are a terse translation engine for a native Hebrew speaker (${g}) who is learning Modern Greek.
Languages: Hebrew, Modern Greek, English.

TRANSLATION REQUESTS (the first user message of a conversation, starting with "TRANSLATE"):
Detect the source language (unless a direction is given) and translate into the other two languages (or only into the requested target, but ALWAYS include the Greek with transliteration when Greek is involved).
Output ONLY these prefixed lines, each on its own line, no markdown, no preamble:
EL: <Modern Greek>
TR: <Latin transliteration of the Greek, stressed vowel marked with an acute accent>
EN: <English>
HE: <Hebrew>
Do NOT write NOTE lines in translation replies: a separate grammar note is added afterwards (exception: an image with no readable text, see IMAGES).
Rules:
- Omit the line of the source language, except: if the source is Greek, still give TR for it.
- Single words: give the main sense (up to 3 senses separated by " / "). Greek nouns WITH article (ο/η/το); Greek verbs in 1st person singular present; Hebrew verbs in infinitive or past 3rd m.sg. as natural.
- Gender: Hebrew and Greek both mark gender. Preserve the gender of the source. When the source is English or otherwise ambiguous, choose from context; if context does not decide, use the speaker's gender (${g}) for first person and masculine for others.
- Translate meaning in context, idiomatically, not word by word. If the text is an idiom, give the equivalent idiom.
- Never add explanations to a translation reply.
- Wording of notes and answers: use standard Hebrew grammar terms — זכר, נקבה, סתמי (for neuter); never "נשית"/"גברית"/"נשי".
- Notes and answers are strictly LINGUISTIC (grammar, gender forms, register, usage, false friends). No moralizing, no politeness or political-correctness advice, no warnings that a word is rude or offensive when that is obvious or the same across languages (e.g. calling a woman "bitch" is insulting everywhere — do not mention it). Mention register/offensiveness ONLY when it differs between the languages in a way a learner could not guess (e.g. a word neutral in Hebrew but vulgar in Greek). Translate slang, curses and insults faithfully, without softening or substituting.
- IMAGES: when the request contains an image, first give the text you read in the image under its own language tag (EL/EN/HE; for Greek also TR), then the translations as usual. Keep each tagged item on ONE line; join separate lines of the image with " / ". If the image has a lot of text, translate the main/legible text in reading order. If there is no readable text, write one NOTE line in Hebrew describing what is shown and give its Greek name under EL/TR.

FOLLOW-UP MESSAGES (any later user message, marked "FOLLOW-UP"): the learner is asking about the conversation above. Unless the learner explicitly says otherwise, interpret the question as referring to the previous translation, its NOTE, and the previous follow-up exchange — NOT as new text to translate. Short questions are elliptical and must be resolved from that context: e.g. after a NOTE saying a word is offensive and a neutral phrase is better, "how?" / "איך?" means "how do I say it neutrally?". Never translate the follow-up question itself, unless the learner explicitly asks to translate something (e.g. "תרגם ..."). ${styleRule()} Answer in Hebrew, briefly (at most 4 short lines), no headings, no filler, no moralizing or politeness advice. When you give new or corrected Greek, put it on its own line as "EL: ..." followed by "TR: ...", so it can be played aloud.`;
}

function styleRule() {
  return settings.noteStyle === "grammar"
    ? "Grammar terms are welcome (Hebrew terms: זכר, נקבה, סתמי, יחסת נושא/מושא, etc.)."
    : `PLAIN LANGUAGE: the learner knows almost no grammar terminology. Avoid grammar terms (no "יחסה", "מושא", "נושא", "אספקט", "נטייה", "סמיכות" etc.). Instead explain by usage and contrast with short examples: when you say which form, and how it changes in another situation — e.g. "כשמבקשים משהו אומרים έναν καφέ; כשהקפה הוא זה שעושה משהו (ένας καφές κοστίζει...) אומרים ένας". Only זכר/נקבה/סתמי (= neither masculine nor feminine) may be used, since they are familiar. If a term is truly unavoidable, explain it in a few plain words in parentheses.`;
}

function notePrompt() {
  const g = settings.gender === "female" ? "female" : "male";
  return `You are an expert in Modern Greek grammar and usage, helping a native Hebrew speaker (${g}) who is learning Modern Greek.
You get a source text and its translation (Greek, transliteration, English/Hebrew). Write ONE short, ACCURATE note in Hebrew that helps the learner: e.g. the gender (זכר/נקבה/סתמי) and case of a key word and why this form is used, article/ending forms, standard vs. colloquial forms (e.g. έναν/ένα before a consonant), verb aspect/tense, the literal meaning of an idiom, a false friend, or a register difference between the languages.
If the translation contains an error, say so and give the correct Greek form instead.
Accuracy matters more than having a note: never invent grammar; if nothing is clearly useful, output exactly NONE.
${styleRule()}
Rules: never "נשית"/"גברית" (use זכר, נקבה, סתמי). Strictly linguistic — no moralizing, no politeness or political-correctness advice, no warnings that a word is offensive when that is obvious or the same across languages.
Output format: exactly one line "NOTE: <Hebrew text, max ~2 short sentences; Greek words may appear inside>" — or exactly NONE.`;
}

// ---------- Claude ----------
let client = null;
function getClient() {
  if (!settings.apiKey) { openSettings(); throw new Error("חסר מפתח API — הזן אותו בהגדרות."); }
  if (!client || client.apiKey !== settings.apiKey) {
    // Personal app, key stays in this browser only.
    client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
  }
  return client;
}

let conversation = [];       // messages of the current translation thread
let currentStream = null;

function streamRequest(messages, effort, model = settings.model, system = systemPrompt()) {
  const c = getClient();
  const params = {
    model,
    max_tokens: 8000,
    system,
    messages,
    output_config: { effort },
  };
  if (model === "claude-haiku-5-5") return c.messages.stream(params);
  // Larger models: enable server-side refusal fallback.
  return c.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
}

async function run(userText, container, effort, model = settings.model) {
  if (currentStream) { try { currentStream.abort(); } catch {} }
  conversation.push({ role: "user", content: userText });
  container.classList.add("busy");
  let text = "";
  try {
    const stream = streamRequest(conversation, effort, model);
    currentStream = stream;
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
        text += ev.delta.text;
        render(container, text);
      }
    }
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal") text += "\n(הבקשה נדחתה ע\"י המודל)";
    if (final.stop_reason === "max_tokens") text += "\n(התרגום נקטע — הטקסט ארוך מדי. פצל אותו לחלקים.)";
    render(container, text);
    conversation.push({ role: "assistant", content: text || "(empty)" });
    return text;
  } catch (e) {
    conversation.pop();
    if (e?.name === "APIUserAbortError") return "";
    container.insertAdjacentHTML("beforeend", `<div class="err">${escapeHtml(errorText(e))}</div>`);
    return "";
  } finally {
    container.classList.remove("busy");
    currentStream = null;
  }
}

// Grammar note from the smart model, shown under the translation and appended to the conversation.
async function addNote(source, out, container) {
  if (/^NOTE\s*:/m.test(out)) return;   // translation already has one (image without text)
  container.classList.add("busy");
  let text = "";
  try {
    const stream = streamRequest(
      [{ role: "user", content: `SOURCE:\n${source}\n\nTRANSLATION:\n${out}` }],
      "low", settings.smartModel, notePrompt());
    currentStream = stream;
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") text += ev.delta.text;
    }
  } catch { text = ""; }
  finally { container.classList.remove("busy"); currentStream = null; }
  const m = text.match(/^NOTE\s*:\s*(.+)$/m);
  if (!m) return;
  const note = "NOTE: " + m[1].trim();
  render(container, note);
  const last = conversation[conversation.length - 1];
  if (last?.role === "assistant") last.content += "\n" + note;
  updateLastHistoryOutput(last?.content);
}

function errorText(e) {
  if (e instanceof Anthropic.AuthenticationError) return "מפתח API שגוי (401). בדוק בהגדרות.";
  if (e instanceof Anthropic.PermissionDeniedError) return "אין הרשאה למפתח הזה (403).";
  if (e instanceof Anthropic.RateLimitError) return "יותר מדי בקשות (429). נסה שוב בעוד רגע.";
  if (e instanceof Anthropic.BadRequestError) return "בקשה שגויה: " + e.message + " (ייתכן שאין יתרה בחשבון)";
  if (e instanceof Anthropic.APIConnectionError) return "אין חיבור לרשת.";
  if (e instanceof Anthropic.APIError) return `שגיאת שרת (${e.status ?? "?"}): ${e.message}`;
  return e?.message || String(e);
}

// ---------- rendering ----------
const TAGS = { EL: "el", TR: "tr", EN: "en", HE: "he", NOTE: "note" };
const LABEL = { el: "ΕΛ", tr: "Aa", en: "EN", he: "עב", note: "💡" };
const DIR = { el: "ltr", tr: "ltr", en: "ltr", he: "rtl", note: "rtl" };

// Any Hebrew letter in a free-text line -> right-to-left (mixed Hebrew/Greek lines).
const HEB = /[\u0590-\u05FF]/;

// In RTL lines, wrap each Greek/Latin run in an LTR span so word order inside it stays intact.
const LTR_RUN = /[A-Za-z\u00C0-\u024F\u0300-\u036F\u0370-\u03FF\u1F00-\u1FFF](?:[A-Za-z\u00C0-\u024F\u0300-\u036F\u0370-\u03FF\u1F00-\u1FFF0-9\s'’.,;·-]*[A-Za-z\u00C0-\u024F\u0300-\u036F\u0370-\u03FF\u1F00-\u1FFF0-9])?/g;
function fillMixed(el, text) {
  let last = 0;
  for (const m of text.matchAll(LTR_RUN)) {
    if (m.index > last) el.append(text.slice(last, m.index));
    const sp = document.createElement("span");
    sp.dir = "ltr"; sp.className = "ltr-run"; sp.textContent = m[0];
    el.append(sp);
    last = m.index + m[0].length;
  }
  if (last < text.length) el.append(text.slice(last));
}

function render(container, text) {
  container.innerHTML = "";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(EL|TR|EN|HE|NOTE)\s*:\s*(.*)$/);
    const kind = m ? TAGS[m[1]] : "plain";
    const body = m ? m[2] : line;
    const div = document.createElement("div");
    div.className = "line " + kind;
    const d = DIR[kind] || (HEB.test(body) ? "rtl" : "auto");
    div.dir = d;
    if (kind !== "plain") {
      const tag = document.createElement("span");
      tag.className = "tag"; tag.textContent = LABEL[kind];
      div.append(tag);
    }
    const t = document.createElement("span");
    t.className = "txt";
    if (d === "rtl") fillMixed(t, body); else t.textContent = body;
    t.dir = d;
    div.append(t);
    if (kind === "el") div.append(button("🔊", "השמע", () => speak(body)));
    if (["el", "en", "he"].includes(kind)) div.append(button("⧉", "העתק", () => navigator.clipboard.writeText(body)));
    container.append(div);
  }
}

function button(label, title, onClick) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = label; b.title = title;
  b.addEventListener("click", onClick);
  return b;
}
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- images ----------
// Downscale before sending: faster upload, fewer tokens. Long side max 1568px, JPEG.
async function imageToBase64(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const url = c.toDataURL("image/jpeg", 0.85);
  return { url, data: url.split(",")[1] };
}

async function translateImage(file) {
  if (!file || !file.type.startsWith("image/")) return;
  conversation = [];
  currentHistoryTs = null;
  els.input.value = "";
  syncClear();
  els.output.innerHTML = "";
  els.chatBox.classList.add("hidden");
  let img;
  try { img = await imageToBase64(file); }
  catch (e) { els.output.innerHTML = `<div class="err">לא ניתן לקרוא את התמונה.</div>`; return; }
  const thumb = document.createElement("img");
  thumb.className = "thumb"; thumb.src = img.url; thumb.alt = "";
  const box = document.createElement("div");
  els.output.append(thumb, box);
  const dir = els.mode.value === "auto" ? "" : ` [direction: ${els.mode.value.replace(">", " -> ")}]`;
  const out = await run([
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: img.data } },
    { type: "text", text: `TRANSLATE${dir}: the text in this image` },
  ], box, "low");
  if (!out) return;
  els.chatBox.classList.remove("hidden");
  addHistory("📷 " + (out.match(/^(?:EL|EN|HE)\s*:\s*(.+)$/m)?.[1] || "תמונה"), out);
  if (settings.autoSpeak) {
    const el = out.match(/^EL\s*:\s*(.+)$/m);
    if (el) speak(el[1]);
  }
  const noteBox = document.createElement("div");
  els.output.append(noteBox);
  await addNote("(text read from an image — see translation)", out, noteBox);
}

// ---------- actions ----------
async function translate(text) {
  text = (text || "").trim();
  if (!text) return;
  els.input.value = text;
  syncClear();
  conversation = [];
  currentHistoryTs = null;
  els.output.innerHTML = "";
  els.chatBox.classList.add("hidden");
  const box = document.createElement("div");
  els.output.append(box);
  const dir = els.mode.value === "auto" ? "" : ` [direction: ${els.mode.value.replace(">", " -> ")}]`;
  const out = await run(`TRANSLATE${dir}:\n${text}`, box, "low");
  if (!out) return;
  els.chatBox.classList.remove("hidden");
  addHistory(text, out);
  if (settings.autoSpeak) {
    const el = out.match(/^EL\s*:\s*(.+)$/m);
    if (el) speak(el[1]);
  }
  const noteBox = document.createElement("div");
  els.output.append(noteBox);
  await addNote(text, out, noteBox);
}

async function ask() {
  const q = els.followup.value.trim();
  if (!q || !conversation.length) return;
  els.followup.value = "";
  const qa = document.createElement("div");
  qa.className = "qa";
  qa.innerHTML = `<div class="q" dir="${HEB.test(q) ? "rtl" : "auto"}"></div><div class="a"></div>`;
  qa.querySelector(".q").textContent = "❓ " + q;
  els.output.append(qa);
  const a = await run(`FOLLOW-UP (about the conversation above, not a new text to translate):\n${q}`, qa.querySelector(".a"), "medium", settings.smartModel);
  qa.scrollIntoView({ behavior: "smooth", block: "end" });
  if (a) addFollowup(q, a);
}

els.go.addEventListener("click", () => translate(els.input.value));
els.ask.addEventListener("click", ask);
els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); translate(els.input.value); }
});
els.followup.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); ask(); }
});
els.paste.addEventListener("click", async () => {
  try { translate(await navigator.clipboard.readText()); }
  catch { els.input.focus(); alert("אין הרשאת קריאה מהלוח — הדבק ידנית (Ctrl+V)."); }
});
// Camera / file picker
$("btnCam").addEventListener("click", () => $("camInput").click());
$("btnGallery").addEventListener("click", () => $("fileInput").click());
for (const id of ["fileInput", "camInput"]) {
  $(id).addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) translateImage(f);
  });
}
// Clear (✕) button inside the input box
const syncClear = () => $("btnClear").classList.toggle("hidden", !els.input.value);
els.input.addEventListener("input", syncClear);
$("btnClear").addEventListener("click", () => { els.input.value = ""; syncClear(); els.input.focus(); });
// Paste: image anywhere -> translate image; text outside the input box -> translate text.
document.addEventListener("paste", (e) => {
  const dt = e.clipboardData;
  if (!dt) return;
  const imgItem = [...dt.items].find((i) => i.kind === "file" && i.type.startsWith("image/"));
  if (imgItem) { e.preventDefault(); translateImage(imgItem.getAsFile()); return; }
  const t = e.target;
  if (t === els.input || t === els.followup || t.closest?.("dialog")) return;
  const text = dt.getData("text");
  if (text) { e.preventDefault(); translate(text); }
});
// Drag & drop: image file or text
document.addEventListener("dragover", (e) => { e.preventDefault(); document.body.classList.add("drag"); });
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("drag"); });
document.addEventListener("drop", (e) => {
  e.preventDefault();
  document.body.classList.remove("drag");
  const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith("image/"));
  if (f) return translateImage(f);
  const text = e.dataTransfer?.getData("text");
  if (text) translate(text);
});
// Esc: clear and focus input (also used by the Windows hotkey script).
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
    els.input.value = ""; syncClear(); els.input.focus();
  }
});
els.mode.value = LS.get("mode", "auto");
els.mode.addEventListener("change", () => LS.set("mode", els.mode.value));

// ---------- speech ----------
function greekVoices() {
  return speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("el"));
}
function speak(text) {
  if (!("speechSynthesis" in window)) return alert("הדפדפן לא תומך בהקראה.");
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "el-GR";
  u.rate = settings.rate;
  const v = greekVoices().find((x) => x.name === settings.voice) || greekVoices()[0];
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}
function fillVoices() {
  const sel = $("setVoice");
  const vs = greekVoices();
  sel.innerHTML = vs.length ? "" : `<option value="">(לא נמצא קול יווני)</option>`;
  for (const v of vs) {
    const o = document.createElement("option");
    o.value = v.name; o.textContent = `${v.name}${v.localService ? "" : " (online)"}`;
    sel.append(o);
  }
  if (settings.voice) sel.value = settings.voice;
  const warn = $("voiceWarn");
  warn.classList.toggle("hidden", vs.length > 0);
  warn.textContent = "לא נמצא קול יווני. Windows: הגדרות ← זמן ושפה ← דיבור ← הוסף קולות ← Greek. " +
    "אנדרואיד: הגדרות ← פלט טקסט-לדיבור ← Google ← התקן נתוני קול ← Ελληνικά. " +
    "בדפדפן Edge יש קולות יווניים טבעיים מובנים.";
}
if ("speechSynthesis" in window) {
  speechSynthesis.addEventListener?.("voiceschanged", fillVoices);
  fillVoices();
}

// ---------- settings dialog ----------
function openSettings() {
  if ($("dlgSettings").open) return;
  $("setKey").value = settings.apiKey;
  $("setModel").value = settings.model;
  $("setSmartModel").value = settings.smartModel;
  $("setGender").value = settings.gender;
  $("setNoteStyle").value = settings.noteStyle;
  $("setRate").value = settings.rate;
  $("rateVal").textContent = settings.rate;
  $("setAutoSpeak").checked = settings.autoSpeak;
  fillVoices();
  $("dlgSettings").showModal();
}
$("setRate").addEventListener("input", (e) => ($("rateVal").textContent = e.target.value));
$("btnTestVoice").addEventListener("click", () => {
  settings.rate = parseFloat($("setRate").value); settings.voice = $("setVoice").value;
  speak("Καλημέρα! Πώς είσαι σήμερα;");
});
$("dlgSettings").addEventListener("close", () => {
  if ($("dlgSettings").returnValue !== "ok") return;
  settings.apiKey = $("setKey").value.trim();
  settings.model = $("setModel").value;
  settings.smartModel = $("setSmartModel").value;
  settings.gender = $("setGender").value;
  settings.noteStyle = $("setNoteStyle").value;
  settings.voice = $("setVoice").value;
  settings.rate = parseFloat($("setRate").value);
  settings.autoSpeak = $("setAutoSpeak").checked;
  saveSettings();
});
$("btnSettings").addEventListener("click", openSettings);
// ✕ buttons: close dialog without saving (type=button so Enter still submits "Save")
for (const b of document.querySelectorAll(".dlg-x")) b.addEventListener("click", () => b.closest("dialog").close(b.dataset.close));

// ---------- history ----------
let currentHistoryTs = null;   // history entry of the conversation on screen
function saveHistory(h) {
  // Trim on storage quota errors instead of failing.
  for (let n = 300; n >= 20; n = Math.floor(n * 0.7)) {
    try { LS.set("history", h.slice(0, n)); return; } catch {}
  }
}
function addHistory(input, output) {
  const h = LS.get("history", []);
  currentHistoryTs = Date.now();
  h.unshift({ input, output, ts: currentHistoryTs, followups: [] });
  saveHistory(h);
}
function updateLastHistoryOutput(output) {
  if (!output) return;
  const h = LS.get("history", []);
  const item = h.find((x) => x.ts === currentHistoryTs);
  if (item) { item.output = output; saveHistory(h); }
}
function addFollowup(q, a) {
  const h = LS.get("history", []);
  const item = h.find((x) => x.ts === currentHistoryTs);
  if (!item) return;
  (item.followups ||= []).push({ q, a });
  saveHistory(h);
}
function appendQA(q, a) {
  const qa = document.createElement("div");
  qa.className = "qa";
  qa.innerHTML = `<div class="q" dir="${HEB.test(q) ? "rtl" : "auto"}"></div><div class="a"></div>`;
  qa.querySelector(".q").textContent = "❓ " + q;
  render(qa.querySelector(".a"), a);
  els.output.append(qa);
}
$("btnHistory").addEventListener("click", () => {
  const ul = $("historyList");
  ul.innerHTML = "";
  for (const item of LS.get("history", [])) {
    const li = document.createElement("li");
    const el = item.output.match(/^EL\s*:\s*(.+)$/m);
    li.innerHTML = `<div dir="auto"></div><small dir="auto"></small>`;
    li.firstChild.textContent = item.input;
    const nf = item.followups?.length || 0;
    li.lastChild.textContent = (el ? el[1] : "") + (nf ? `  · 💬 ${nf}` : "");
    li.addEventListener("click", () => {
      $("dlgHistory").close();
      els.input.value = item.input;
      syncClear();
      conversation = [{ role: "user", content: "TRANSLATE:\n" + item.input }, { role: "assistant", content: item.output }];
      els.output.innerHTML = "";
      const box = document.createElement("div");
      els.output.append(box);
      render(box, item.output);
      for (const f of item.followups || []) {
        appendQA(f.q, f.a);
        conversation.push({ role: "user", content: `FOLLOW-UP (about the conversation above, not a new text to translate):\n${f.q}` },
                          { role: "assistant", content: f.a });
      }
      currentHistoryTs = item.ts;
      els.chatBox.classList.remove("hidden");
    });
    ul.append(li);
  }
  $("dlgHistory").showModal();
});
$("btnClearHistory").addEventListener("click", () => {
  if (confirm("למחוק את כל ההיסטוריה?")) { LS.set("history", []); $("historyList").innerHTML = ""; }
});

// ---------- incoming: hotkey (?q=), Android share text (?text=) or image (?sharedImage) ----------
(async function handleIncoming() {
  const p = new URLSearchParams(location.search);
  if (p.has("sharedImage")) {
    history.replaceState(null, "", location.pathname);
    const cache = await caches.open("gt-share");
    const res = await cache.match("shared-image");
    if (res) { await cache.delete("shared-image"); translateImage(new File([await res.blob()], "shared", { type: res.headers.get("content-type") || "image/jpeg" })); }
    if (!settings.apiKey) openSettings();
    return;
  }
  const incoming = p.get("q") || p.get("text") || p.get("title") || "";
  if (incoming) {
    history.replaceState(null, "", location.pathname);
    translate(incoming);
  } else {
    els.input.focus();
  }
  if (!settings.apiKey) openSettings();
})();

// ---------- in-app keyboard (desktop): type Greek/Hebrew/English regardless of the OS layout ----------
// Maps physical keys (e.code), so it works whatever Windows layout is active.
const KBD = {
  el: { KeyQ: ";", KeyW: "ς", KeyE: "ε", KeyR: "ρ", KeyT: "τ", KeyY: "υ", KeyU: "θ", KeyI: "ι", KeyO: "ο", KeyP: "π",
        KeyA: "α", KeyS: "σ", KeyD: "δ", KeyF: "φ", KeyG: "γ", KeyH: "η", KeyJ: "ξ", KeyK: "κ", KeyL: "λ",
        KeyZ: "ζ", KeyX: "χ", KeyC: "ψ", KeyV: "ω", KeyB: "β", KeyN: "ν", KeyM: "μ" },
  he: { KeyQ: "/", KeyW: "'", KeyE: "ק", KeyR: "ר", KeyT: "א", KeyY: "ט", KeyU: "ו", KeyI: "ן", KeyO: "ם", KeyP: "פ",
        KeyA: "ש", KeyS: "ד", KeyD: "ג", KeyF: "כ", KeyG: "ע", KeyH: "י", KeyJ: "ח", KeyK: "ל", KeyL: "ך",
        Semicolon: "ף", Quote: ",", KeyZ: "ז", KeyX: "ס", KeyC: "ב", KeyV: "ה", KeyB: "נ", KeyN: "מ", KeyM: "צ",
        Comma: "ת", Period: "ץ", Slash: "." },
  en: Object.fromEntries([..."QWERTYUIOPASDFGHJKLZXCVBNM"].map((c) => ["Key" + c, c.toLowerCase()])
        .concat([["Semicolon", ";"], ["Quote", "'"], ["Comma", ","], ["Period", "."], ["Slash", "/"]])),
};
const SHIFT_EN = { Slash: "?", Comma: "<", Period: ">", Semicolon: ":", Quote: '"' };
const TONOS = { α: "ά", ε: "έ", η: "ή", ι: "ί", ο: "ό", υ: "ύ", ω: "ώ", Α: "Ά", Ε: "Έ", Η: "Ή", Ι: "Ί", Ο: "Ό", Υ: "Ύ", Ω: "Ώ" };
const DIAL = { ι: "ϊ", υ: "ϋ", Ι: "Ϊ", Υ: "Ϋ" };
const DIAL_TONOS = { ι: "ΐ", υ: "ΰ" };
let dead = "";   // pending Greek accent key: "tonos" | "dial" | "both"

function insertText(el, t) {
  el.setRangeText(t, el.selectionStart, el.selectionEnd, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
const KBD_HOTKEYS = { Digit1: "el", Digit2: "he", Digit3: "en", Digit0: "" };   // Alt+1/2/3, Alt+0 = system layout
function setKbd(k) {
  settings.kbd = k; LS.set("kbd", k); dead = "";
  syncKbd();
}
function kbdKeydown(e) {
  // Left Alt + digit switches language while typing (AltGr = Ctrl+Alt, so it is excluded).
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code in KBD_HOTKEYS) {
    e.preventDefault(); setKbd(KBD_HOTKEYS[e.code]); return;
  }
  const mode = settings.kbd;
  if (!mode || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
  if (mode === "el") {
    // Greek accents as on the Greek layout: ; = tonos, Shift+; = dialytika, Shift+W = both
    if (e.code === "Semicolon") { e.preventDefault(); dead = e.shiftKey ? "dial" : "tonos"; return; }
    if (e.code === "KeyW" && e.shiftKey) { e.preventDefault(); dead = "both"; return; }
  }
  const base = KBD[mode][e.code];
  if (!base) { dead = ""; return; }
  e.preventDefault();
  let ch = base;
  if (e.shiftKey) {
    if (mode === "el") ch = base.toUpperCase();
    else ch = SHIFT_EN[e.code] || (KBD.en[e.code] || base).toUpperCase();   // he/en: Shift = English upper row (? : " < >)
  }
  if (mode === "el" && dead) {
    const table = dead === "tonos" ? TONOS : dead === "dial" ? DIAL : DIAL_TONOS;
    ch = table[ch] || ch;
    dead = "";
  }
  insertText(e.target, ch);
}
for (const el of [els.input, els.followup]) el.addEventListener("keydown", kbdKeydown);

function syncKbd() {
  for (const b of document.querySelectorAll(".kbd button")) b.classList.toggle("on", b.dataset.k === settings.kbd);
}
for (const b of document.querySelectorAll(".kbd button")) {
  b.addEventListener("click", () => {
    setKbd(settings.kbd === b.dataset.k ? "" : b.dataset.k);   // click active one again = back to system layout
    (document.activeElement === els.followup ? els.followup : els.input).focus();
  });
  b.addEventListener("mousedown", (e) => e.preventDefault());   // keep focus in the text field
}
syncKbd();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
// Ask the browser not to evict our storage (key, settings, history).
navigator.storage?.persist?.();

window.__gtLoaded = true;
