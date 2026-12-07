import csv
import io
import json
import unittest
import zipfile

from PIL import Image

from app.converters import (
    MAX_FILE_BYTES,
    _read_office_text,
    convert_file,
    format_catalog,
)


class ConverterTests(unittest.TestCase):
    def test_catalog_lists_only_supported_pairs(self):
        catalog = format_catalog()
        self.assertIn("png", catalog)
        self.assertIn("pdf", catalog)
        self.assertIn("docx", catalog)
        self.assertNotIn("exe", catalog)
        self.assertIn("json", catalog["csv"])
        self.assertIn("txt", catalog["pdf"])
        self.assertNotIn("txt", catalog["txt"])
        self.assertNotIn("png", catalog["png"])

    def test_csv_to_json_and_json_to_csv(self):
        result, name, mime = convert_file(
            b"name,amount\nAda,3\n", "records.csv", "json"
        )
        self.assertEqual(name, "records.json")
        self.assertEqual(mime, "application/json")
        self.assertEqual(json.loads(result), [{"name": "Ada", "amount": "3"}])

        result, name, _ = convert_file(result, name, "csv")
        rows = list(csv.DictReader(io.StringIO(result.decode())))
        self.assertEqual(name, "records.csv")
        self.assertEqual(rows, [{"name": "Ada", "amount": "3"}])

    def test_text_to_html_escapes_markup(self):
        result, _, _ = convert_file(b"<script>alert(1)</script>\nHello", "note.txt", "html")
        self.assertNotIn(b"<script>", result)
        self.assertIn(b"&lt;script&gt;", result)
        self.assertIn(b"<p>Hello</p>", result)

    def test_text_and_pdf_conversion(self):
        pdf, filename, mime = convert_file(b"Hello from a text file.", "note.txt", "pdf")
        self.assertEqual(filename, "note.pdf")
        self.assertEqual(mime, "application/pdf")
        text, output_name, _ = convert_file(pdf, filename, "txt")
        self.assertEqual(output_name, "note.txt")
        self.assertIn(b"Hello from a text file.", text)

    def test_image_conversion_respects_output_format(self):
        image_bytes = io.BytesIO()
        Image.new("RGB", (4, 3), "red").save(image_bytes, format="PNG")
        result, name, _ = convert_file(image_bytes.getvalue(), "picture.png", "jpg")
        with Image.open(io.BytesIO(result)) as converted:
            self.assertEqual(converted.format, "JPEG")
            self.assertEqual(converted.size, (4, 3))
        self.assertEqual(name, "picture.jpg")

    def test_rejects_bad_pairs_invalid_json_and_oversized_files(self):
        with self.assertRaisesRegex(ValueError, "not supported"):
            convert_file(b"hi", "note.txt", "mp4")
        with self.assertRaisesRegex(ValueError, "not valid"):
            convert_file(b"{", "rows.json", "csv")
        with self.assertRaisesRegex(ValueError, "50 MB"):
            convert_file(b"x" * (MAX_FILE_BYTES + 1), "note.txt", "md")

    def test_extracts_text_from_docx_without_extracting_archive(self):
        office = io.BytesIO()
        with zipfile.ZipFile(office, "w") as archive:
            archive.writestr(
                "word/document.xml",
                '<document xmlns:w="urn:test"><w:p><w:r><w:t>Hello</w:t></w:r></w:p></document>',
            )
        self.assertEqual(_read_office_text("docx", office.getvalue()), "Hello")

    def test_rejects_invalid_office_archive(self):
        with self.assertRaisesRegex(ValueError, "not a valid office document"):
            _read_office_text("docx", b"not a zip")


if __name__ == "__main__":
    unittest.main()
