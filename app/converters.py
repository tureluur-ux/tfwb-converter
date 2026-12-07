from __future__ import annotations

import csv
import html
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree

from PIL import Image, ImageOps, UnidentifiedImageError
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_IMAGE_PIXELS = 25_000_000
MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 2_000
MAX_PDF_PAGES = 500
FFMPEG_TIMEOUT_SECONDS = 60

IMAGE_FORMATS = {
    "png": "PNG",
    "jpg": "JPEG",
    "jpeg": "JPEG",
    "webp": "WEBP",
    "bmp": "BMP",
    "tif": "TIFF",
    "tiff": "TIFF",
    "gif": "GIF",
}
MEDIA_FORMATS = {
    "mp3", "wav", "ogg", "flac", "m4a",
    "mp4", "webm", "mkv", "mov", "avi",
}
TEXT_FORMATS = {"txt", "md", "html"}
DOCUMENT_FORMATS = {"docx", "pptx", "odt"}


def _conversion_targets(source: str) -> list[str]:
    if source in IMAGE_FORMATS:
        return [ext for ext in IMAGE_FORMATS if ext != source]
    if source in {"csv", "json"}:
        return ["json" if source == "csv" else "csv"]
    if source in TEXT_FORMATS:
        return sorted((TEXT_FORMATS | {"pdf"}) - {source})
    if source in {"pdf", *DOCUMENT_FORMATS}:
        return ["txt", "md"]
    if source in MEDIA_FORMATS:
        return sorted(MEDIA_FORMATS - {source})
    return []


def format_catalog() -> dict[str, list[str]]:
    extensions = (
        set(IMAGE_FORMATS)
        | {"csv", "json", "pdf"}
        | TEXT_FORMATS
        | DOCUMENT_FORMATS
        | MEDIA_FORMATS
    )
    return {
        ext: _conversion_targets(ext)
        for ext in sorted(extensions)
        if _conversion_targets(ext)
    }


class _VisibleTextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._hidden_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style"}:
            self._hidden_depth += 1
        elif tag in {"br", "p", "div", "li", "tr", "h1", "h2", "h3"}:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style"} and self._hidden_depth:
            self._hidden_depth -= 1
        elif tag in {"p", "div", "li", "tr", "h1", "h2", "h3"}:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._hidden_depth:
            self.parts.append(data)


def _plain_text(source: str, data: bytes) -> str:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError("Text files must use UTF-8 encoding.") from exc
    if source == "html":
        parser = _VisibleTextParser()
        parser.feed(text)
        text = "".join(parser.parts)
    elif source == "md":
        text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
        text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
        text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.MULTILINE)
        text = re.sub(r"[*_`~]", "", text)
    return re.sub(r"\n[ \t]*\n(?:[ \t]*\n)+", "\n\n", text).strip()


def _csv_to_json(data: bytes) -> bytes:
    try:
        reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""))
        if not reader.fieldnames or any(not name for name in reader.fieldnames):
            raise ValueError("CSV files must include a header row with named columns.")
        if len(set(reader.fieldnames)) != len(reader.fieldnames):
            raise ValueError("CSV column names must be unique.")
        rows = list(reader)
    except UnicodeDecodeError as exc:
        raise ValueError("CSV files must use UTF-8 encoding.") from exc
    return json.dumps(rows, ensure_ascii=False, indent=2).encode("utf-8")


def _json_to_csv(data: bytes) -> bytes:
    try:
        rows = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("The uploaded file is not valid UTF-8 JSON.") from exc
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise ValueError("JSON-to-CSV requires a list of objects.")
    headers = list(dict.fromkeys(key for row in rows for key in row))
    if not headers:
        raise ValueError("The JSON list must contain at least one object with columns.")
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=headers, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue().encode("utf-8")


def _read_office_text(source: str, data: bytes) -> str:
    wanted = {
        "docx": ("word/document.xml",),
        "pptx": None,
        "odt": ("content.xml",),
    }[source]
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            members = archive.infolist()
            if len(members) > MAX_ARCHIVE_MEMBERS:
                raise ValueError("The document contains too many internal files.")
            if sum(item.file_size for item in members) > MAX_ARCHIVE_BYTES:
                raise ValueError("The document expands beyond the safe processing limit.")
            if wanted is not None:
                xml_names = [name for name in wanted if name in archive.namelist()]
            else:
                xml_names = sorted(
                    (name for name in archive.namelist()
                     if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)),
                    key=lambda name: int(re.search(r"slide(\d+)\.xml$", name).group(1)),
                )
            if not xml_names:
                raise ValueError("The uploaded file is not a supported office document.")
            fragments: list[str] = []
            for name in xml_names:
                root = ElementTree.fromstring(archive.read(name))
                fragments.extend(
                    element.text or ""
                    for element in root.iter()
                    if element.tag.rsplit("}", 1)[-1] in {"t", "p"}
                )
    except (zipfile.BadZipFile, ElementTree.ParseError, KeyError) as exc:
        raise ValueError("The uploaded file is not a valid office document.") from exc
    return "\n".join(part for part in fragments if part.strip())


def _pdf_to_text(data: bytes) -> str:
    try:
        reader = PdfReader(io.BytesIO(data), strict=True)
        if len(reader.pages) > MAX_PDF_PAGES:
            raise ValueError(f"PDFs are limited to {MAX_PDF_PAGES} pages.")
        return "\n\n".join(page.extract_text() or "" for page in reader.pages).strip()
    except ValueError:
        raise
    except (PdfReadError, OSError, EOFError, KeyError, TypeError) as exc:
        raise ValueError("The uploaded file is not a readable PDF.") from exc


def _text_to_pdf(text: str) -> bytes:
    output = io.BytesIO()
    pdf = canvas.Canvas(output, pagesize=A4, pageCompression=1)
    page_width, page_height = A4
    margin = 48
    font_name, font_size = "Helvetica", 10
    max_width = page_width - 2 * margin
    line_height = 14
    pdf.setFont(font_name, font_size)
    y = page_height - margin
    for paragraph in text.splitlines() or [""]:
        words = paragraph.split()
        line = ""
        for word in words:
            candidate = f"{line} {word}".strip()
            if line and stringWidth(candidate, font_name, font_size) > max_width:
                if y < margin:
                    pdf.showPage()
                    pdf.setFont(font_name, font_size)
                    y = page_height - margin
                pdf.drawString(margin, y, line)
                y -= line_height
                line = word
            else:
                line = candidate
        if y < margin:
            pdf.showPage()
            pdf.setFont(font_name, font_size)
            y = page_height - margin
        pdf.drawString(margin, y, line)
        y -= line_height
    pdf.save()
    return output.getvalue()


def _image_convert(data: bytes, source: str, target: str) -> bytes:
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS:
                raise ValueError("Images are limited to 25 megapixels.")
            image.seek(0)
            image = ImageOps.exif_transpose(image)
            if image.mode in {"RGBA", "LA"} or "transparency" in image.info:
                if target in {"jpg", "jpeg", "bmp"}:
                    background = Image.new("RGB", image.size, "white")
                    if image.mode != "RGBA":
                        image = image.convert("RGBA")
                    background.paste(image, mask=image.getchannel("A"))
                    image = background
            elif image.mode not in {"RGB", "L"}:
                image = image.convert("RGB")
            output = io.BytesIO()
            image.save(output, format=IMAGE_FORMATS[target], optimize=True)
            return output.getvalue()
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError("The uploaded file is not a readable image.") from exc


def _media_convert(data: bytes, source: str, target: str) -> bytes:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise ValueError("Audio/video conversion requires FFmpeg to be installed on the server.")
    with tempfile.TemporaryDirectory(prefix="tfwb-converter-") as directory:
        input_path = Path(directory) / f"input.{source}"
        output_path = Path(directory) / f"output.{target}"
        input_path.write_bytes(data)
        try:
            subprocess.run(
                [
                    ffmpeg, "-nostdin", "-v", "error", "-y",
                    "-i", os.fspath(input_path), "-t", "120",
                    "-threads", "1", "-fs", str(MAX_FILE_BYTES), os.fspath(output_path),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                timeout=FFMPEG_TIMEOUT_SECONDS,
            )
        except subprocess.TimeoutExpired as exc:
            raise ValueError("Media conversion timed out (maximum processing time: 60 seconds).") from exc
        except subprocess.CalledProcessError as exc:
            raise ValueError("FFmpeg could not convert this media file to the selected format.") from exc
        if not output_path.is_file():
            raise ValueError("FFmpeg did not produce an output file.")
        result = output_path.read_bytes()
        if len(result) > MAX_FILE_BYTES:
            raise ValueError("The converted file exceeds the 50 MB output limit.")
        return result


def convert_file(data: bytes, filename: str, target_format: str) -> tuple[bytes, str, str]:
    if len(data) > MAX_FILE_BYTES:
        raise ValueError("Files are limited to 50 MB.")
    source = Path(filename.replace("\\", "/")).suffix.lower().lstrip(".")
    target = target_format.lower().lstrip(".")
    catalog = format_catalog()
    if source not in catalog:
        raise ValueError(f".{source or 'unknown'} files are not supported.")
    if target not in catalog[source]:
        raise ValueError(f"Converting .{source} to .{target or 'unknown'} is not supported.")

    if source in IMAGE_FORMATS:
        result = _image_convert(data, source, target)
    elif source in {"csv", "json"}:
        result = _csv_to_json(data) if source == "csv" else _json_to_csv(data)
    elif source in TEXT_FORMATS:
        text = _plain_text(source, data)
        if target == "txt":
            result = text.encode("utf-8")
        elif target == "md":
            result = (text + "\n").encode("utf-8")
        elif target == "html":
            paragraphs = "".join(
                f"<p>{html.escape(line)}</p>" for line in text.splitlines() if line.strip()
            )
            result = (
                "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\">"
                f"<body>{paragraphs}</body></html>"
            ).encode("utf-8")
        else:
            result = _text_to_pdf(text)
    elif source in DOCUMENT_FORMATS:
        text = _read_office_text(source, data)
        result = (text + "\n").encode("utf-8")
    elif source == "pdf":
        result = (_pdf_to_text(data) + "\n").encode("utf-8")
    else:
        result = _media_convert(data, source, target)

    if len(result) > MAX_FILE_BYTES:
        raise ValueError("The converted file exceeds the 50 MB output limit.")
    stem = Path(filename.replace("\\", "/")).stem or "converted"
    safe_stem = re.sub(r"[^A-Za-z0-9._-]+", "-", stem).strip(".-_")[:80] or "converted"
    mime_types = {
        "html": "text/html",
        "md": "text/markdown",
        "txt": "text/plain",
        "json": "application/json",
        "csv": "text/csv",
        "pdf": "application/pdf",
    }
    return result, f"{safe_stem}.{target}", mime_types.get(target, "application/octet-stream")
