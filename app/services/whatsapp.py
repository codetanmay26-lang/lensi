"""Optional Twilio-backed WhatsApp sender helper.

If Twilio environment variables are configured, this module provides a
`send_whatsapp` function to send messages (and media) via Twilio's API.
If not configured or the Twilio client is unavailable, calls will raise
an informative RuntimeError.
"""
from typing import Optional
import logging
from ..config import TWILIO_ENABLED, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM

if TWILIO_ENABLED:
    try:
        from twilio.rest import Client
        _tw_client = Client(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN)
    except Exception as e:
        logging.warning(f"Twilio client failed to initialize: {e}")
        _tw_client = None
else:
    _tw_client = None


def send_whatsapp(to_number: str, body: str, media_url: Optional[str] = None) -> dict:
    """Send a WhatsApp message via Twilio.

    Args:
        to_number: recipient in international format, e.g. +123456789
        body: message text
        media_url: optional publicly accessible media URL

    Returns:
        dict: Twilio API response (message sid etc.)

    Raises:
        RuntimeError if Twilio is not configured or send fails.
    """
    if not _tw_client:
        raise RuntimeError("Twilio client is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_WHATSAPP_FROM in the environment to enable server-side sending.")

    try:
        from_number = TWILIO_WHATSAPP_FROM
        to = f"whatsapp:{to_number}"
        from_ = f"whatsapp:{from_number}"
        payload = {"body": body, "from_": from_, "to": to}
        if media_url:
            payload["media_url"] = [media_url]

        message = _tw_client.messages.create(
            body=body,
            from_=from_,
            to=to,
            media_url=[media_url] if media_url else None
        )
        return {"sid": getattr(message, 'sid', None), "status": getattr(message, 'status', None)}
    except Exception as e:
        logging.error(f"Twilio send failed: {e}")
        raise
