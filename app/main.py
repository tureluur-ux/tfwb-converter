from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from app.converters import MAX_FILE_BYTES, convert_file, format_catalog

app = FastAPI(
    title="tfwb-converter",
    description="Free, open-source file conversions with transparent format support.",
    version="1.0.0",
)
WEB_DIR = Path(__file__).resolve().parent.parent / "web"


@app.get("/")
def home() -> FileResponse:
    return FileResponse(WEB_DIR / "index.html")


@app.get("/api/formats")
def formats() -> dict[str, list[str]]:
    return format_catalog()


@app.post("/api/convert")
async def convert(file: UploadFile = File(...), target_format: str = Form(...)) -> StreamingResponse:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Choose a file to convert.")
    chunks: list[bytes] = []
    size = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        size += len(chunk)
        if size > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail="Files are limited to 50 MB.")
        chunks.append(chunk)
    try:
        result, output_name, media_type = convert_file(
            b"".join(chunks), file.filename, target_format
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    headers = {"Content-Disposition": f'attachment; filename="{output_name}"'}
    return StreamingResponse(iter([result]), media_type=media_type, headers=headers)


app.mount("/", StaticFiles(directory=WEB_DIR), name="web")
