# tfwb-converter

A free, open-source file converter with a small web interface and a JSON API. It runs on your own machine or server; it does not depend on paid conversion services or store a user file library.

**"Every file" is not a realistic format promise.** This project deliberately lists the formats it can convert and returns a clear error for unsupported pairs. Scanned PDFs need OCR, and DRM-protected, damaged, proprietary or uncommon files may not be readable.

## Run locally

Requires Python 3.10 or newer.

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload
```

Open <http://127.0.0.1:8000>. The API is documented at <http://127.0.0.1:8000/docs>.

For audio/video conversion, install FFmpeg separately and make `ffmpeg` available on the server's `PATH`. Media conversion has a 120-second output duration limit and a 60-second processing timeout. The app works without FFmpeg; media conversions then return an explanatory error.

## Supported conversions

The live API catalog at `/api/formats` is authoritative. Current conversions include:

| Category | Formats and conversions |
| --- | --- |
| Images | PNG, JPG/JPEG, WebP, BMP, TIFF and GIF to another listed raster format. Animated images use their first frame. |
| Data | CSV ↔ JSON. CSV uses its first row as unique column names; JSON-to-CSV expects a list of objects. |
| Text | TXT, Markdown and HTML to one another or PDF. HTML is reduced to visible text; output HTML is escaped. |
| Documents | DOCX, PPTX, ODT and PDF to plain TXT or Markdown. This extracts text only; layout, images and formatting are not preserved. |
| Audio/video | Between listed MP3, WAV, OGG, FLAC, M4A, MP4, WebM, MKV, MOV and AVI formats, when FFmpeg is installed. Codec support depends on the FFmpeg build. |

PDF extraction does not include OCR. No conversion is promised for extensions or format pairs absent from the API catalog.

## Safety and privacy

- Uploads and generated outputs are limited to 50 MB.
- Images are limited to 25 megapixels; PDF extraction is limited to 500 pages.
- Office archives have limits on uncompressed size and member count. Media processing uses a fixed FFmpeg executable (no shell), 1 thread and a timeout.
- Files are processed in memory or temporary directories and are not saved as a user library. Run the server only in an environment where you trust the host and its administrators.
- This is a minimal local-use app, not an internet-hardened multi-user service. Put it behind HTTPS and appropriate authentication, request-size limits and isolation before exposing it publicly.

## Tests

```powershell
python -m unittest discover -s tests -v
```

## License

The application is MIT-licensed. Third-party libraries and optional tools have their own licenses; see their upstream projects for details.
