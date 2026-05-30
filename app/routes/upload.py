from fastapi import APIRouter, UploadFile, File, HTTPException
from pathlib import Path
import uuid
import logging

from ..config import STATIC_DIR

router = APIRouter(prefix="/api")

@router.post('/upload_image')
async def upload_image(file: UploadFile = File(...)):
    """Save uploaded image to static/uploads and return a public URL path."""
    try:
        upload_dir = STATIC_DIR / 'uploads'
        upload_dir.mkdir(parents=True, exist_ok=True)
        ext = Path(file.filename).suffix or '.jpg'
        name = f"{uuid.uuid4().hex}{ext}"
        dest = upload_dir / name
        contents = await file.read()
        dest.write_bytes(contents)
        url = f"/static/uploads/{name}"
        return {"ok": True, "url": url}
    except Exception as e:
        logging.error(f"Upload failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))
