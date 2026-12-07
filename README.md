# tfwb-converter

Free, open-source file conversion. **Use the public website at <https://tureluur-ux.github.io/tfwb-converter/>**: no account is needed, and supported files are converted locally in your browser rather than uploaded.

“Every file” is not a realistic format promise. The website and optional self-hosted API list what they actually convert; unsupported formats return an explanation. DRM-protected, damaged, proprietary or uncommon files may not be readable.

## Public website formats

| Category | Hosted conversions |
| --- | --- |
| Images | PNG, JPG/JPEG, WebP, BMP and GIF to PNG, JPG or WebP. Animated GIFs use their first frame. Browser decoder support may vary. |
| Data | CSV ↔ JSON. CSV uses unique headers; JSON-to-CSV requires a list of objects. |
| Text | TXT, Markdown and HTML to one another or a simple text-only PDF. Rich styling and layout are not preserved. |
| Office documents | DOCX, PPTX and ODT to plain text or Markdown. Text only; images and layout are not preserved. |

PDF extraction/OCR, TIFF and audio/video conversion are not available on GitHub Pages. The hosted site is static and runs without a conversion server.

## Run locally

The browser-only website can be opened locally, or served from any static web host. The optional Python API adds server-side formats. It requires Python 3.10 or newer:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload
```

Open <http://127.0.0.1:8000>. The API is documented at <http://127.0.0.1:8000/docs>.

The self-hosted API additionally converts TIFF images, extracts text from PDFs, and can transcode MP3, WAV, OGG, FLAC, M4A, MP4, WebM, MKV, MOV and AVI when FFmpeg is installed on the server. Media codec support depends on the FFmpeg build. Media processing has a 120-second output duration limit and a 60-second timeout. The API does not provide OCR or preserve office-document layout.

## Privacy and safety

- The public website processes files in the browser; it does not upload them to this repository or a conversion service.
- Website and API uploads/outputs are limited to 50 MB. Images are limited to 25 megapixels. The API additionally limits PDF extraction to 500 pages.
- Office archives have limits on uncompressed size and member count. The browser checks ZIP metadata before decompressing individual document text files.
- The self-hosted API is not an internet-hardened multi-user service. Put it behind HTTPS, authentication, request-size limits and process isolation before exposing it publicly.

## Tests

```powershell
npm test
python -m unittest discover -s tests -v
```

GitHub Pages deploys the `web/` directory on pushes to `main` using `.github/workflows/pages.yml`.

## License

The application is MIT-licensed. The hosted browser converter uses built-in browser APIs and no external conversion services.
