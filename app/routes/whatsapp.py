from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from ..services.whatsapp import send_whatsapp
from ..config import TWILIO_ENABLED

router = APIRouter(prefix="/api")

class WhatsAppPayload(BaseModel):
    phone: str
    text: str
    media_url: str | None = None


@router.post('/send_whatsapp')
async def api_send_whatsapp(payload: WhatsAppPayload):
    """Send a WhatsApp message using configured Twilio credentials.

    If Twilio is not configured, return 400 to indicate the server cannot
    send programmatically; the client should fallback to opening the
    wa.me link.
    """
    if not TWILIO_ENABLED:
        raise HTTPException(status_code=400, detail="Twilio not configured on server")

    try:
        resp = send_whatsapp(payload.phone, payload.text, payload.media_url)
        return {"ok": True, "result": resp}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
