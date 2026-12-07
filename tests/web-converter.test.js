import assert from "node:assert/strict";
import test from "node:test";

import {
  csvToJson,
  getTargets,
  jsonToCsv,
  parseCsv,
  textToHtml,
  textToPdf,
} from "../web/converter.js";

test("the hosted format catalog excludes conversions it cannot perform", () => {
  assert.deepEqual(getTargets("png"), ["jpg", "webp"]);
  assert.deepEqual(getTargets("csv"), ["json"]);
  assert.deepEqual(getTargets("docx"), ["txt", "md"]);
  assert.deepEqual(getTargets("pdf"), []);
  assert.deepEqual(getTargets("mp4"), []);
  assert.deepEqual(getTargets("tiff"), []);
});

test("CSV parsing handles commas, escaped quotes, and embedded newlines", () => {
  const rows = parseCsv('name,note\r\nAda,"Hello, ""world"""\r\nGrace,"one\ntwo"\r\n');
  assert.deepEqual(rows, [
    { name: "Ada", note: 'Hello, "world"' },
    { name: "Grace", note: "one\ntwo" },
  ]);
});

test("CSV and JSON round-trip quoted values", () => {
  const csv = jsonToCsv('[{"name":"Ada, Lovelace","note":"said \\"hello\\""}]');
  assert.deepEqual(JSON.parse(csvToJson(csv)), [
    { name: "Ada, Lovelace", note: 'said "hello"' },
  ]);
});

test("rejects malformed or ambiguous CSV and non-object JSON", () => {
  assert.throws(() => parseCsv('name,note\nAda,"unfinished'), /unclosed quoted field/);
  assert.throws(() => parseCsv("name,name\nAda,Lovelace"), /must be unique/);
  assert.throws(() => jsonToCsv('["not an object"]'), /list of objects/);
});

test("HTML conversion escapes source markup", () => {
  const html = textToHtml("<script>alert(1)</script>", "txt");
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test("text-to-PDF generates a valid PDF structure and paginates", () => {
  const blob = textToPdf(Array.from({ length: 60 }, (_, index) => `Line ${index + 1}`).join("\n"));
  assert.equal(blob.type, "application/pdf");
  return blob.text().then((pdf) => {
    assert.match(pdf, /^%PDF-1\.4/);
    assert.match(pdf, /\/Count 2/);
    assert.match(pdf, /startxref\n\d+\n%%EOF/);
  });
});
