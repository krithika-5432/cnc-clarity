"""Outbound email via SMTP (Mailpit in development). Message bodies are never logged."""

from __future__ import annotations

import logging
import smtplib
import uuid
from email.message import EmailMessage

from cnc_clarity.config import get_settings

log = logging.getLogger("cnc_clarity.email")


def send_email(to: str, subject: str, body: str) -> bool:
    s = get_settings()
    msg = EmailMessage()
    msg["From"] = s.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    try:
        if s.smtp_backend == "file":
            # Development-only fallback when no SMTP server (Mailpit) is running. Refused in production.
            s.mail_outbox_dir.mkdir(parents=True, exist_ok=True)
            (s.mail_outbox_dir / f"{uuid.uuid4()}.eml").write_bytes(bytes(msg))
            return True
        with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=10) as smtp:
            if s.smtp_starttls:
                smtp.starttls()
            if s.smtp_user and s.smtp_password:
                smtp.login(s.smtp_user, s.smtp_password)
            smtp.send_message(msg)
        return True
    except (OSError, smtplib.SMTPException) as exc:
        log.warning("email delivery failed: %s", type(exc).__name__)
        return False
