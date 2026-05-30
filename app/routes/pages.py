"""
LENSI Page Routes
HTML page serving routes.
"""
import os
from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse
from fastapi.responses import FileResponse
from fastapi.templating import Jinja2Templates

router = APIRouter()

# Templates directory
templates_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "templates")
templates = Jinja2Templates(directory=templates_dir)


@router.get("/", response_class=HTMLResponse)
async def home(request: Request):
    """Serve the main application page."""
    return templates.TemplateResponse(request=request, name="index.html")


@router.get("/favicon.ico")
async def favicon():
    """Serve a favicon so browsers don't log 404 on the root page."""
    root_dir = os.path.dirname(os.path.dirname(os.path.dirname(__file__)))
    return FileResponse(os.path.join(root_dir, "static", "images", "icon-512.png"), media_type="image/png")


@router.get("/apple-touch-icon.png")
async def apple_touch_icon():
    """Serve the same icon for touch devices."""
    root_dir = os.path.dirname(os.path.dirname(os.path.dirname(__file__)))
    return FileResponse(os.path.join(root_dir, "static", "images", "icon-512.png"), media_type="image/png")
