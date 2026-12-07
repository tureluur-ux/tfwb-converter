export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 25_000_000;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_ARCHIVE_MEMBERS = 2_000;

const IMAGE_FORMATS = new Set(["png", "jpg", "jpeg", "webp", "bmp", "gif"]);
const TEXT_FORMATS = new Set(["txt", "md", "html"]);
const DOCUMENT_FORMATS = new Set(["docx", "pptx", "odt"]);

export function getTargets(source) {
  if (IMAGE_FORMATS.has(source)) {
    return ["png", "jpg", "webp"].filter((format) => format !== source);
  }
  if (source === "csv") return ["json"];
  if (source === "json") return ["csv"];
  if (TEXT_FORMATS.has(source)) {
    return [...TEXT_FORMATS, "pdf"].filter((format) => format !== source);
  }
  if (DOCUMENT_FORMATS.has(source)) return ["txt", "md"];
  return [];
}

export function parseCsv(input) {
  const text = input.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n" || character === "\r") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (character === "\r" && text[index + 1] === "\n") index += 1;
    } else if (character === '"') {
      throw new Error("CSV contains a quote in an unquoted field.");
    } else {
      cell += character;
    }
  }

  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  if (!rows.length || !rows[0].length || rows[0].some((header) => !header.trim())) {
    throw new Error("CSV needs a header row with named columns.");
  }

  const headers = rows.shift();
  if (new Set(headers).size !== headers.length) {
    throw new Error("CSV column names must be unique.");
  }
  return rows
    .filter((values) => values.some((value) => value !== ""))
    .map((values) => Object.fromEntries(
      headers.map((header, index) => [header, values[index] ?? ""]),
    ));
}

export function csvToJson(input) {
  return `${JSON.stringify(parseCsv(input), null, 2)}\n`;
}

function csvCell(value) {
  let text = value;
  if (text === null || text === undefined) text = "";
  else if (typeof text === "object") text = JSON.stringify(text);
  else text = String(text);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function jsonToCsv(input) {
  let rows;
  try {
    rows = JSON.parse(input.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("The uploaded file is not valid JSON.");
  }
  if (!Array.isArray(rows) || rows.some((row) => row === null || Array.isArray(row) || typeof row !== "object")) {
    throw new Error("JSON-to-CSV requires a list of objects.");
  }
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  if (!headers.length) throw new Error("The JSON list must contain at least one object with columns.");
  return [headers, ...rows.map((row) => headers.map((header) => row[header]))]
    .map((values) => values.map(csvCell).join(","))
    .join("\r\n") + "\r\n";
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function markdownInline(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

export function textToHtml(text, source = "txt") {
  const blocks = [];
  let paragraph = [];
  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(`<p>${paragraph.map((line) => markdownInline(line)).join("<br>")}</p>`);
      paragraph = [];
    }
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const heading = source === "md" ? line.match(/^\s{0,3}(#{1,6})\s+(.+)$/) : null;
    if (heading) {
      flushParagraph();
      const level = heading[1].length;
      blocks.push(`<h${level}>${markdownInline(heading[2])}</h${level}>`);
    } else if (!line.trim()) {
      flushParagraph();
    } else {
      paragraph.push(line);
    }
  }
  flushParagraph();
  return `<!doctype html><html lang="en"><meta charset="utf-8"><body>${blocks.join("\n")}</body></html>`;
}

function textFromMarkdown(text) {
  return text
    .replace(/```[^\n]*\n?/g, "")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/[*_~`]/g, "")
    .trim();
}

function textFromHtml(text) {
  const parsed = new DOMParser().parseFromString(text, "text/html");
  parsed.querySelectorAll("script,style,noscript,template").forEach((node) => node.remove());
  parsed.querySelectorAll("br,hr").forEach((node) => node.replaceWith("\n"));
  parsed.querySelectorAll("p,div,li,blockquote,h1,h2,h3,h4,h5,h6,tr").forEach((node) => {
    node.prepend(parsed.createTextNode("\n"));
    node.append(parsed.createTextNode("\n"));
  });
  return parsed.body.textContent.replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n").trim();
}

function plainText(source, text) {
  if (source === "html") return textFromHtml(text);
  if (source === "md") return textFromMarkdown(text);
  return text.trim();
}

function pdfTextBytes(text) {
  const replacements = new Map([
    ["\u2018", "'"], ["\u2019", "'"], ["\u201c", '"'], ["\u201d", '"'],
    ["\u2013", "-"], ["\u2014", "-"], ["\u2022", "*"], ["\u2026", "..."],
  ]);
  return Array.from(text, (character) => {
    if (replacements.has(character)) return replacements.get(character).charCodeAt(0);
    const code = character.codePointAt(0);
    return code >= 32 && code <= 126 || code >= 160 && code <= 255 ? code : 63;
  });
}

function pdfHex(text) {
  return pdfTextBytes(text).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function textToPdf(text) {
  const lines = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    const characters = Array.from(paragraph);
    if (!characters.length) {
      lines.push("");
      continue;
    }
    while (characters.length > 82) lines.push(characters.splice(0, 82).join(""));
    lines.push(characters.join(""));
  }
  const pageLines = [];
  for (let index = 0; index < lines.length; index += 48) {
    pageLines.push(lines.slice(index, index + 48));
  }
  if (!pageLines.length) pageLines.push([""]);

  const objects = [];
  const pageIds = pageLines.map((_, index) => 3 + index * 2);
  const fontId = 3 + pageLines.length * 2;
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  pageLines.forEach((page, index) => {
    const pageId = pageIds[index];
    const contentId = pageId + 1;
    const commands = [
      "BT",
      "/F1 10 Tf",
      "50 790 Td",
      "14 TL",
      ...page.map((line) => `<${pdfHex(line)}> Tj\nT*`),
      "ET",
    ].join("\n");
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`;
  });
  objects[fontId] = "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>";

  let output = "%PDF-1.4\n";
  const offsets = [0];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = output.length;
    output += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefOffset = output.length;
  output += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    output += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Blob([new TextEncoder().encode(output)], { type: "application/pdf" });
}

function findEndOfCentralDirectory(bytes, view) {
  const start = Math.max(0, bytes.length - 65_557);
  for (let offset = bytes.length - 22; offset >= start; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50 &&
        offset + 22 + view.getUint16(offset + 20, true) === bytes.length) return offset;
  }
  throw new Error("This office document has an invalid ZIP archive.");
}

function listZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEndOfCentralDirectory(bytes, view);
  const disk = view.getUint16(end + 4, true);
  const directoryDisk = view.getUint16(end + 6, true);
  const diskEntries = view.getUint16(end + 8, true);
  const count = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  const directoryOffset = view.getUint32(end + 16, true);
  if (disk || directoryDisk || diskEntries !== count || count > MAX_ARCHIVE_MEMBERS ||
      count === 0xffff || directoryOffset + directorySize > end) {
    throw new Error("This office document uses an unsupported or unsafe ZIP structure.");
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries = [];
  let offset = directoryOffset;
  let expandedSize = 0;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > directoryOffset + directorySize ||
        view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("This office document has an invalid ZIP directory.");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const nameEnd = offset + 46 + nameLength;
    const next = nameEnd + extraLength + commentLength;
    if (next > directoryOffset + directorySize ||
        compressedSize === 0xffffffff || uncompressedSize === 0xffffffff ||
        localOffset === 0xffffffff) {
      throw new Error("This office document uses an unsupported ZIP64 archive.");
    }
    expandedSize += uncompressedSize;
    if (expandedSize > MAX_ARCHIVE_BYTES) {
      throw new Error("This office document expands beyond the 100 MB processing limit.");
    }
    entries.push({
      name: decoder.decode(bytes.subarray(offset + 46, nameEnd)),
      flags,
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
    });
    offset = next;
  }
  return { entries, view };
}

async function extractZipEntry(bytes, view, entry) {
  if (entry.flags & 1) throw new Error("Password-protected office documents are not supported.");
  const offset = entry.localOffset;
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) {
    throw new Error("This office document has an invalid ZIP member.");
  }
  const nameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const start = offset + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > bytes.length) throw new Error("This office document is truncated.");
  const compressed = bytes.subarray(start, end);

  if (entry.method === 0) {
    if (compressed.length !== entry.uncompressedSize) {
      throw new Error("This office document has a corrupt ZIP member.");
    }
    return compressed.slice();
  }
  if (entry.method !== 8 || typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot decompress this office document.");
  }
  let stream;
  try {
    stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  } catch {
    throw new Error("This browser does not support office-document decompression.");
  }
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > MAX_ARCHIVE_BYTES || length > entry.uncompressedSize) {
      await reader.cancel();
      throw new Error("An office document member exceeds its declared safe size.");
    }
    chunks.push(value);
  }
  if (length !== entry.uncompressedSize) throw new Error("This office document has a corrupt ZIP member.");
  const output = new Uint8Array(length);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

async function officeText(file, source) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_FILE_BYTES) throw new Error("Files are limited to 50 MB.");
  const { entries, view } = listZipEntries(bytes);
  let wanted;
  if (source === "docx") wanted = entries.filter((entry) => entry.name === "word/document.xml");
  else if (source === "odt") wanted = entries.filter((entry) => entry.name === "content.xml");
  else {
    wanted = entries
      .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/.test(entry.name))
      .sort((left, right) => {
        const a = Number(left.name.match(/slide(\d+)\.xml$/)[1]);
        const b = Number(right.name.match(/slide(\d+)\.xml$/)[1]);
        return a - b;
      });
  }
  if (!wanted.length) throw new Error("No readable document text was found.");
  const paragraphs = [];
  for (const entry of wanted) {
    const xmlBytes = await extractZipEntry(bytes, view, entry);
    const document = new DOMParser().parseFromString(new TextDecoder().decode(xmlBytes), "application/xml");
    if (document.querySelector("parsererror")) throw new Error("This office document has invalid XML.");
    paragraphs.push(...Array.from(document.getElementsByTagNameNS("*", "p"), (element) => element.textContent));
  }
  return paragraphs.filter((paragraph) => paragraph.trim()).join("\n");
}

async function imageBlob(file, target) {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) {
      throw new Error("Images are limited to 25 megapixels.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot create an image canvas.");
    if (target === "jpg") {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0);
    const mime = target === "jpg" ? "image/jpeg" : `image/${target}`;
    const output = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.92));
    if (!output || output.type !== mime) {
      throw new Error(`This browser cannot encode ${target.toUpperCase()} images.`);
    }
    return output;
  } finally {
    bitmap.close();
  }
}

function outputMime(extension) {
  return ({
    txt: "text/plain;charset=utf-8",
    md: "text/markdown;charset=utf-8",
    html: "text/html;charset=utf-8",
    json: "application/json;charset=utf-8",
    csv: "text/csv;charset=utf-8",
    pdf: "application/pdf",
  })[extension] || "application/octet-stream";
}

export async function convertFile(file, target) {
  if (file.size > MAX_FILE_BYTES) throw new Error("Files are limited to 50 MB.");
  const filename = file.name.replaceAll("\\", "/").split("/").pop();
  const source = filename.includes(".") ? filename.split(".").pop().toLowerCase() : "";
  if (!getTargets(source).includes(target)) {
    throw new Error(`Converting .${source || "unknown"} to .${target} is not supported on the hosted website.`);
  }

  let blob;
  if (IMAGE_FORMATS.has(source)) {
    blob = await imageBlob(file, target);
  } else if (source === "csv" || source === "json") {
    const text = await file.text();
    const output = source === "csv" ? csvToJson(text) : jsonToCsv(text);
    blob = new Blob([output], { type: outputMime(target) });
  } else if (TEXT_FORMATS.has(source)) {
    const content = await file.text();
    const text = plainText(source, content);
    let output;
    if (target === "txt" || target === "md") output = `${text}\n`;
    else if (target === "html") output = textToHtml(text, source);
    else output = textToPdf(text);
    blob = output instanceof Blob ? output : new Blob([output], { type: outputMime(target) });
  } else {
    const text = await officeText(file, source);
    blob = new Blob([`${text}\n`], { type: outputMime(target) });
  }

  if (blob.size > MAX_FILE_BYTES) throw new Error("The converted file exceeds the 50 MB output limit.");
  const stem = filename.replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[._-]+|[._-]+$/g, "").slice(0, 80) || "converted";
  return { blob, filename: `${stem}.${target}` };
}

function setStatus(element, message, kind = "") {
  element.textContent = message;
  element.className = `status ${kind}`;
}

function initializePage() {
  const fileInput = document.querySelector("#file-input");
  const sourceSelect = document.querySelector("#source-format");
  const targetSelect = document.querySelector("#target-format");
  const convertButton = document.querySelector("#convert-button");
  const status = document.querySelector("#status");
  const dropZone = document.querySelector("#drop-zone");
  const fileName = document.querySelector("#file-name");
  let selectedFile = null;

  function updateFile(file) {
    selectedFile = file;
    fileName.textContent = file?.name || "";
    const extension = file?.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
    const targets = getTargets(extension);
    sourceSelect.replaceChildren(new Option(extension ? `.${extension}` : "Unknown format", extension));
    sourceSelect.disabled = !extension;
    targetSelect.replaceChildren(...targets.map((format) => new Option(`.${format}`, format)));
    targetSelect.disabled = !targets.length;
    convertButton.disabled = !file || !targets.length;
    setStatus(
      status,
      targets.length
        ? `${targets.length} target format${targets.length === 1 ? "" : "s"} available. Your file stays in this browser.`
        : "This format is not supported on the hosted website. See the format list below.",
      targets.length ? "" : "error",
    );
  }

  fileInput.addEventListener("change", () => updateFile(fileInput.files[0]));
  for (const eventName of ["dragenter", "dragover"]) {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.add("dragging");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.remove("dragging");
    });
  }
  dropZone.addEventListener("drop", (event) => {
    const file = event.dataTransfer.files[0];
    if (file) updateFile(file);
  });

  convertButton.addEventListener("click", async () => {
    if (!selectedFile || !targetSelect.value) return;
    convertButton.disabled = true;
    convertButton.textContent = "Converting…";
    setStatus(status, "Converting locally in your browser…");
    try {
      const result = await convertFile(selectedFile, targetSelect.value);
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus(status, "Done — your download has started.", "success");
    } catch (error) {
      setStatus(status, error.message || "Conversion failed.", "error");
    } finally {
      convertButton.disabled = !selectedFile || !getTargets(selectedFile.name.split(".").pop().toLowerCase()).length;
      convertButton.textContent = "Convert file";
    }
  });
}

if (typeof document !== "undefined") initializePage();
