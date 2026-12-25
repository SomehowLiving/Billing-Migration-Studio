// Port of services/csv_service.py, including the parts of Python's csv module
// it uses: Sniffer (delimiter detection) and DictReader.
import { ServerError, isInt, str, strip, toFloat } from "./python.js";

const FIELD_LIMIT = 131072;
const DELIMITERS = [",", ";", "\t", "|"];

/**
 * The backend uses chardet. This covers the encodings billing exports come in:
 * ASCII, UTF-8, UTF-16 and, for anything else, Windows-1252.
 */
export function detectEncoding(bytes) {
  const sample = bytes.subarray(0, 10000);
  if (sample[0] === 0xef && sample[1] === 0xbb && sample[2] === 0xbf) return "UTF-8-SIG";
  if (sample[0] === 0xff && sample[1] === 0xfe) return "UTF-16";
  if (sample[0] === 0xfe && sample[1] === 0xff) return "UTF-16";

  const zeros = [0, 0];
  sample.forEach((byte, i) => { if (byte === 0) zeros[i % 2] += 1; });
  if (zeros[1] > sample.length / 6 && zeros[0] === 0) return "utf-16-le";
  if (zeros[0] > sample.length / 6 && zeros[1] === 0) return "utf-16-be";

  if (sample.every((byte) => byte < 0x80)) return "ascii";
  try {
    // stream: the sample may end in the middle of a character.
    new TextDecoder("utf-8", { fatal: true }).decode(sample, { stream: true });
    return "utf-8";
  } catch {
    return "Windows-1252";
  }
}

function decode(bytes, encoding) {
  switch (encoding) {
    case "ascii":
      // Only the first 10,000 bytes were checked, so later ones can still be non-ASCII.
      return new TextDecoder("windows-1252").decode(bytes.map((b) => (b < 0x80 ? b : 0x81)))
        .replace(/\x81/g, "\ufffd");
    case "Windows-1252":
      return new TextDecoder("windows-1252").decode(bytes).replace(/[\x81\x8d\x8f\x90\x9d]/g, "\ufffd");
    case "UTF-16":
      return new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
    case "utf-16-le":
      return new TextDecoder("utf-16le").decode(bytes);
    case "utf-16-be":
      return new TextDecoder("utf-16be").decode(bytes);
    default:
      return new TextDecoder("utf-8").decode(bytes);
  }
}

const count = (line, piece) => line.split(piece).length - 1;

const DELIM = "(?<delim>[^\\p{L}\\p{N}_\\n\"'])(?<space> ?)";
const QUOTED = "(?<quote>[\"']).*?\\k<quote>";
const QUOTE_PATTERNS = [
  `${DELIM}${QUOTED}\\k<delim>`,
  `(?:^|\\n)${QUOTED}${DELIM}`,
  `${DELIM}${QUOTED}(?:$|\\n)`,
  `(?:^|\\n)${QUOTED}(?:$|\\n)`,
].map((source) => new RegExp(source, "gmsu"));

/** First choice: the character that sits next to quoted text. */
function delimiterFromQuotes(sample) {
  // In JavaScript ^ and $ also match around these three; in Python only around \n.
  const data = sample.replace(/\r/g, "\ue000").replace(/\u2028/g, "\ue001").replace(/\u2029/g, "\ue002");
  for (const pattern of QUOTE_PATTERNS) {
    const matches = [...data.matchAll(pattern)];
    if (matches.length === 0) continue;
    const seen = new Map();
    for (const { groups } of matches) {
      if (DELIMITERS.includes(groups.delim)) seen.set(groups.delim, (seen.get(groups.delim) || 0) + 1);
    }
    return mostCommon(seen)?.[0] || "";
  }
  return "";
}

function mostCommon(counts) {
  let best = null;
  for (const entry of counts) if (!best || entry[1] > best[1]) best = entry;
  return best;
}

/** Second choice: the character that appears equally often on each line. */
function delimiterFromFrequency(sample) {
  const lines = sample.split("\n").filter(Boolean);
  const chunk = Math.min(10, lines.length);
  const candidates = ["\t", ",", ";", "|"];
  const frequency = new Map(candidates.map((c) => [c, new Map()]));
  const modes = new Map();
  const found = new Set();

  for (let start = 0, round = 1; start < lines.length; start += chunk, round += 1) {
    for (const line of lines.slice(start, start + chunk)) {
      for (const c of candidates) {
        const n = count(line, c);
        frequency.get(c).set(n, (frequency.get(c).get(n) || 0) + 1);
      }
    }
    for (const c of candidates) {
      const seen = frequency.get(c);
      if (seen.size === 1 && seen.has(0)) continue;
      const [perLine, times] = mostCommon(seen);
      let others = -times;
      for (const n of seen.values()) others += n;
      modes.set(c, [perLine, times - others]);
    }
    const total = Math.min(chunk * round, lines.length);
    for (let consistency = 1.0; found.size === 0 && consistency >= 0.9; consistency -= 0.01) {
      for (const [c, [perLine, score]] of modes) {
        if (perLine > 0 && score > 0 && score / total >= consistency) found.add(c);
      }
    }
    if (found.size === 1) return [...found][0];
  }
  return [",", "\t", ";"].find((c) => found.has(c)) || "";
}

export function detectDelimiter(sample) {
  return delimiterFromQuotes(sample) || delimiterFromFrequency(sample) || ",";
}

/** csv.reader with the default dialect. Yields one array of strings per record. */
function* readRecords(text, delimiter) {
  let pos = 0;
  while (pos < text.length) {
    let fields = [];
    let field = "";
    let state = "start-record";
    const add = (c) => {
      if (field.length >= FIELD_LIMIT) throw new ServerError("field larger than field limit");
      field += c;
    };
    const save = () => { fields.push(field); field = ""; };

    do {
      const newline = text.indexOf("\n", pos);
      const end = newline === -1 ? text.length : newline + 1;
      // One step past the end stands for the end-of-line signal.
      for (let i = pos; i <= end; i += 1) {
        const eol = i === end;
        const c = eol ? "" : text[i];
        const isBreak = c === "\n" || c === "\r";

        if (state === "start-record") {
          if (eol) break;
          if (isBreak) { state = "after-break"; continue; }
          state = "start-field";
        }
        if (state === "start-field") {
          if (eol || isBreak) { save(); state = eol ? "start-record" : "after-break"; }
          else if (c === '"') state = "quoted";
          else if (c === delimiter) save();
          else { add(c); state = "field"; }
        } else if (state === "field") {
          if (eol || isBreak) { save(); state = eol ? "start-record" : "after-break"; }
          else if (c === delimiter) { save(); state = "start-field"; }
          else add(c);
        } else if (state === "quoted") {
          if (c === '"') state = "quote-in-quoted";
          else if (!eol) add(c);
        } else if (state === "quote-in-quoted") {
          if (c === '"') { add(c); state = "quoted"; }
          else if (c === delimiter) { save(); state = "start-field"; }
          else if (eol || isBreak) { save(); state = eol ? "start-record" : "after-break"; }
          else { add(c); state = "field"; }
        } else if (state === "after-break") {
          if (eol) state = "start-record";
          else if (!isBreak) throw new ServerError("new-line character seen in unquoted field");
        }
      }
      pos = end;
    } while (state !== "start-record" && pos < text.length);

    // The file ended inside a quoted field: keep what there is.
    if (state !== "start-record") save();
    yield fields;
  }
}

/** Object.fromEntries makes own properties even for names like "__proto__". */
function toRow(headers, record) {
  const entries = headers.map((h, i) => [h, i < record.length ? record[i] : null]);
  // Python files surplus cells under None, which JSON stores as "null".
  if (record.length > headers.length) entries.push(["null", record.slice(headers.length)]);
  return Object.fromEntries(entries);
}

export function parseCsv(bytes) {
  const encoding = detectEncoding(bytes);
  const text = decode(bytes, encoding);
  const delimiter = detectDelimiter(Array.from(text.slice(0, 8192)).slice(0, 4096).join(""));

  const records = readRecords(text, delimiter);
  const headers = records.next().value || [];
  const rows = [];
  for (const record of records) if (record.length > 0) rows.push(toRow(headers, record));
  return { rows, encoding, delimiter, headers };
}

export function inferSchema(rows, headers) {
  const schema = headers.map((header) => {
    const types = new Set();
    const samples = [];
    for (const row of rows.slice(0, 200)) {
      const raw = row[header];
      if (raw === null || raw === undefined) continue;
      const value = strip(str(raw));
      if (value === "") continue;
      samples.push(value);
      if (isInt(value)) types.add("integer");
      else if (toFloat(value) !== null) types.add("float");
      else if (value.includes("@") && value.includes(".")) types.add("email");
      else types.add("string");
    }
    const type = ["string", "email", "float", "integer"].find((t) => types.has(t)) || "string";
    return [header, { type, samples: samples.slice(0, 3) }];
  });
  return Object.fromEntries(schema);
}
