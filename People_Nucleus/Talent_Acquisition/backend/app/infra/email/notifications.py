"""
Candidate communications: email + Amazon Pinpoint (SMS / WhatsApp).
Every send is logged to the Communications table so the CRM timeline is complete.

Email transport: the shared `mailer` (the internal SMTP relay or Microsoft Graph)
is used when it is configured — the SAME transport the sign-in codes use, so ONE
setting carries every email the system sends. Only if that isn't configured do we
fall back to the older paths (authenticated SMTP, then Amazon SES), so nothing
changes for a deployment that already relies on those.
"""
import html as _html
import logging

import boto3

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, to_dynamo
from app.infra.email import mailer


def _plain_html(body: str) -> str:
    """Wrap a plain-text body as minimal HTML so it can go through the HTML
    mailer while the plain text is kept as the alternative part."""
    return ('<div style="font:14px/1.6 system-ui,-apple-system,sans-serif;color:#111;'
            'white-space:pre-wrap">' + _html.escape(body or "") + "</div>")

log = logging.getLogger("moxiv.notify")
_ses = _pinpoint = None


def ses():
    global _ses
    if _ses is None:
        _ses = boto3.client("ses", region_name=config.AWS_REGION)
    return _ses


def pinpoint():
    global _pinpoint
    if _pinpoint is None:
        _pinpoint = boto3.client("pinpoint", region_name=config.AWS_REGION)
    return _pinpoint


def _log(tenant_id, candidate_id, channel, direction, body, status):
    db.put(config.T_COMMS, to_dynamo({
        "pk": f"{tenant_id}#{candidate_id}",
        "ts": now_iso(),
        "tenant_id": tenant_id, "candidate_id": candidate_id,
        "channel": channel, "direction": direction,
        "body": body, "status": status,
    }))


def _smtp_enabled() -> bool:
    return bool(config.SMTP_HOST and config.SMTP_USER and config.SMTP_PASSWORD)


def _send_smtp(to_email: str, subject: str, body: str):
    """Send over SMTP (e.g. Gmail app-password). App passwords are shown with
    spaces for readability — strip them before logging in."""
    import smtplib
    from email.mime.text import MIMEText

    msg = MIMEText(body)
    msg["Subject"] = subject
    msg["From"] = config.SMTP_FROM or config.SMTP_USER
    msg["To"] = to_email
    with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=30) as server:
        server.starttls()
        server.login(config.SMTP_USER, config.SMTP_PASSWORD.replace(" ", ""))
        server.send_message(msg)


def send_email(tenant_id, candidate_id, to_email, subject, body):
    status = "SENT"
    try:
        if not to_email or "@" not in to_email:
            raise RuntimeError(f"invalid recipient: {to_email!r}")
        if mailer.ready():
            # The shared relay / Graph transport — same one the sign-in codes use.
            mailer.send_html(to_email, subject, _plain_html(body), text=body)
        elif _smtp_enabled():
            _send_smtp(to_email, subject, body)
        else:
            ses().send_email(
                Source=config.SES_FROM_EMAIL,
                Destination={"ToAddresses": [to_email]},
                Message={"Subject": {"Data": subject},
                         "Body": {"Text": {"Data": body}}},
            )
    except Exception as exc:  # noqa: BLE001
        log.warning("email send failed (%s): %s", _transport_name(), exc)
        status = "FAILED"
    _log(tenant_id, candidate_id, "email", "outbound", body, status)
    return {"status": status}


def _transport_name() -> str:
    if mailer.ready():
        return f"mailer:{mailer.backend()}"
    return "smtp" if _smtp_enabled() else "ses"


def send_sms(tenant_id, candidate_id, phone, body, application_id=None):
    """Send a plain-text SMS via the Jazz PeopleHub gateway and log it on the
    candidate's comms timeline. Never raises."""
    from app.infra.sms import peoplehub
    res = peoplehub.send(phone, body)
    status = "SENT" if res.get("ok") else "FAILED"
    _log(tenant_id, candidate_id, "sms", "outbound", body, status)
    return {"status": status, **res}


def maybe_sms(tenant_id, candidate_id, phone, body):
    """Best-effort candidate SMS: only sends when SMS_ENABLED is on and a phone
    exists. Returns a reason when skipped. Never raises."""
    if not getattr(config, "SMS_ENABLED", False):
        return {"skipped": "sms_disabled"}
    if not (phone or "").strip():
        return {"skipped": "no_phone"}
    try:
        return send_sms(tenant_id, candidate_id, phone, body)
    except Exception as exc:  # noqa: BLE001
        log.warning("candidate SMS failed for %s: %s", candidate_id, exc)
        return {"error": str(exc)[:160]}


# ── stage SMS helpers (the three approved candidate templates) ───────────────
def sms_interview_invite(tenant_id, candidate_id, phone, *, name, role):
    from app.infra.sms import peoplehub
    return maybe_sms(tenant_id, candidate_id, phone, peoplehub.tpl_interview_invite(name, role))


def sms_application_update(tenant_id, candidate_id, phone, *, name, role):
    from app.infra.sms import peoplehub
    return maybe_sms(tenant_id, candidate_id, phone, peoplehub.tpl_application_update(name, role))


def sms_offer(tenant_id, candidate_id, phone, *, name, role):
    from app.infra.sms import peoplehub
    return maybe_sms(tenant_id, candidate_id, phone, peoplehub.tpl_offer(name, role))


# ── HTML email (for templated notifications with buttons) ───────────────────
def _send_smtp_html(to_email: str, subject: str, html: str, text: str):
    import smtplib
    from email.mime.text import MIMEText
    from email.mime.multipart import MIMEMultipart
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = config.SMTP_FROM or config.SMTP_USER
    msg["To"] = to_email
    msg.attach(MIMEText(text, "plain"))
    msg.attach(MIMEText(html, "html"))
    with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=30) as server:
        server.starttls()
        server.login(config.SMTP_USER, config.SMTP_PASSWORD.replace(" ", ""))
        server.send_message(msg)


def send_html_email(tenant_id, key, to_email, subject, html, text=""):
    status = "SENT"
    try:
        if not to_email or "@" not in to_email:
            raise RuntimeError(f"invalid recipient: {to_email!r}")
        alt = text or "See the HTML version of this email."
        if mailer.ready():
            # The shared relay / Graph transport — same one the sign-in codes use.
            mailer.send_html(to_email, subject, html, text=alt)
        elif _smtp_enabled():
            _send_smtp_html(to_email, subject, html, alt)
        else:
            ses().send_email(
                Source=config.SES_FROM_EMAIL,
                Destination={"ToAddresses": [to_email]},
                Message={"Subject": {"Data": subject},
                         "Body": {"Html": {"Data": html},
                                  "Text": {"Data": text or subject}}})
    except Exception as exc:  # noqa: BLE001
        log.warning("html email send failed (%s): %s", _transport_name(), exc)
        status = "FAILED"
    _log(tenant_id, key, "email", "outbound", subject, status)
    return {"status": status}


# ── brand + email design system (table-based, email-client-safe) ────────────
_ACCENT = "#6b1f6b"          # Nucleus plum — labels + secondary actions
_HEADER_BG = "#3d0e49"       # deep aubergine header band
_HAIRLINE = "#a3238e"        # magenta accent rule under the header
_FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
# JazzWorld brand mark for the email header (hosted on the portal's own origin).
_LOGO_URL = ((config.PUBLIC_APP_BASE_URL or "https://people-nucleus.jazz.com.pk").rstrip("/")
             + "/jazzworld_logo.jpeg")


def _button(href: str, label: str, color: str = _ACCENT) -> str:
    """A padded, rounded call-to-action link that renders consistently across
    Gmail / Outlook / Apple Mail (inline styles, no external assets)."""
    if not href:
        return ""   # e.g. an internal-only post has no LinkedIn / careers link
    return (f'<a href="{href}" target="_blank" '
            f'style="display:inline-block;padding:14px 30px;margin:4px;background:{color};'
            f'color:#ffffff;text-decoration:none;border-radius:9px;font-size:15px;'
            f'font-weight:600;line-height:1;font-family:{_FONT}">{label}</a>')


def _info_card(rows: list[tuple[str, str]], heading: str = "Interview details") -> str:
    """A tinted, accent-bordered details card with aligned label/value rows.
    Rows whose value is empty are dropped."""
    body = ""
    for k, v in rows:
        if not v:
            continue
        body += (f'<tr>'
                 f'<td style="padding:6px 18px 6px 0;color:#7a8089;font-size:13px;'
                 f'vertical-align:top;white-space:nowrap">{k}</td>'
                 f'<td style="padding:6px 0;color:#1f2430;font-size:14px;font-weight:600;'
                 f'vertical-align:top">{v}</td></tr>')
    return (f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
            f'style="background:#f7f3f9;border-left:3px solid {_ACCENT};border-radius:10px;'
            f'margin:20px 0"><tr><td style="padding:16px 20px">'
            f'<div style="font-size:13px;font-weight:700;color:{_ACCENT};padding-bottom:10px">'
            f'{heading}</div>'
            f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%">{body}</table>'
            f'</td></tr></table>')


def _shell(inner: str, *, preheader: str = "", footer: str = "") -> str:
    """Wrap an email body in the Nucleus chrome: a centred 600px card with a
    branded header band, accent rule, padded body and a muted footer. Built from
    nested tables + inline styles so it survives Gmail and Outlook."""
    _ = footer  # footer intentionally omitted from the email chrome
    pre = (f'<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;'
           f'opacity:0;color:transparent;height:0;width:0">{preheader}</div>') if preheader else ""
    return (
        f'<div style="margin:0;padding:0;background:#eef0f4">{pre}'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="background:#eef0f4;padding:28px 12px"><tr><td align="center">'
        f'<table role="presentation" width="600" cellpadding="0" cellspacing="0" '
        f'style="width:600px;max-width:100%;background:#ffffff;border-radius:14px;'
        f'overflow:hidden;border:1px solid #e4e6ec;font-family:{_FONT}">'
        # header band
        f'<tr><td style="background:{_HEADER_BG};padding:22px 32px">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
        f'<td style="vertical-align:middle">'
        f'<span style="font-size:22px;font-weight:700;color:#ffffff;letter-spacing:.2px">People-Nucleus</span>'
        f'</td><td align="right" style="vertical-align:middle">'
        f'<img src="{_LOGO_URL}" alt="JazzWorld" width="34" height="34" '
        f'style="width:34px;height:34px;border-radius:50%;display:inline-block;border:0" />'
        f'</td></tr></table></td></tr>'
        # accent hairline
        f'<tr><td style="height:3px;line-height:3px;font-size:0;background:{_HAIRLINE}">&nbsp;</td></tr>'
        # body
        f'<tr><td style="padding:30px 32px;color:#1f2430;font-size:15px;line-height:1.6">{inner}</td></tr>'
        f'</table>'
        f'</td></tr></table></div>')


def send_resignation_accepted_email(tenant_id, resignation_id, to_email, *, employee_name,
                                    position, department, location, resignation_date,
                                    last_working_day, line_manager_name, tm_url, ta_url,
                                    company_name="Jazz"):
    """Exact 'Resignation Accepted – [Employee Name] | Next Steps' template, with
    the two decision buttons wired to signed action links."""
    subject = f"Resignation Accepted – {employee_name} | Next Steps"
    html = _shell(
        f"<p>Dear {line_manager_name},</p>"
        f"<p>This is to inform you that the resignation submitted by <b>{employee_name}</b>, "
        f"{position}, has been formally accepted. The employee's last working day is "
        f"<b>{last_working_day}</b>.</p>"
        f"<p>To initiate the appropriate next steps for the position, please review the options "
        f"below and select the relevant talent process:</p>"
        f'<div style="text-align:center;margin:20px 0">'
        f"{_button(tm_url, 'INITIATE TALENT MANAGEMENT', '#5b21b6')}"
        f"{_button(ta_url, 'INITIATE TALENT ACQUISITION', '#0e7490')}</div>"
        f'<p style="font-size:13px;color:#555"><b>Initiate Talent Management</b> — explore an internal '
        f"talent movement or succession opportunity for the position.<br>"
        f"<b>Initiate Talent Acquisition</b> — initiate an external/internal hiring process to fill "
        f"the position.</p>"
        f'<div style="background:#f6f6f8;border-radius:8px;padding:14px;margin:16px 0">'
        f"<b>Position Details</b><br>Employee: {employee_name}<br>Position: {position}<br>"
        f"Department: {department}<br>Location: {location}<br>Resignation Date: {resignation_date}<br>"
        f"Last Working Day: {last_working_day}</div>"
        f"<p>Your selection will automatically route the request to the relevant workflow and team, "
        f"allowing the replacement process to be initiated without further manual intervention.</p>"
        f"<p>Regards,<br>People &amp; Organization<br>{company_name}</p>")
    text = (f"Dear {line_manager_name}, the resignation of {employee_name} ({position}) has been "
            f"accepted. Last working day: {last_working_day}.\n\n"
            f"Initiate Talent Management: {tm_url}\nInitiate Talent Acquisition: {ta_url}")
    return send_html_email(tenant_id, resignation_id, to_email, subject, html, text)


def send_resignation_approval_email(tenant_id, resignation_id, to_email, *, approver_name,
                                    res, approve_url, company_name="JazzWorld"):
    """Resignation approval request to the line manager / HOD, with the employee's
    details and a single Approve button (the link is idempotent)."""
    name = res.get("employee_name") or "An employee"
    subject = f"[Approval needed] Resignation – {name}"
    dept = res.get("department") or ""
    if res.get("sub_department"):
        dept = f"{dept} / {res['sub_department']}"
    rows = [
        ("Employee", name),
        ("Designation", res.get("designation") or res.get("position")),
        ("Department", dept),
        ("Location", res.get("location")),
        ("Resignation date", res.get("resignation_date")),
        ("Last working day", res.get("last_working_day")),
        ("Notice period", res.get("notice_period")),
    ]
    details = "".join(
        f'<tr><td style="padding:4px 14px 4px 0;color:#666">{k}</td>'
        f'<td style="padding:4px 0;font-weight:600">{v or "—"}</td></tr>' for k, v in rows)
    html = _shell(
        f"<p>Dear {approver_name},</p>"
        f"<p><b>{name}</b> has submitted their resignation, which requires your approval. "
        f"Please review the details below and approve to proceed.</p>"
        f'<table style="background:#f6f6f8;border-radius:8px;padding:8px 14px;margin:14px 0;'
        f'border-collapse:collapse">{details}</table>'
        f'<div style="text-align:center;margin:24px 0">'
        f"{_button(approve_url, '✓ Approve resignation', '#16a34a')}</div>"
        # The button is a bearer link (no sign-in): whoever has it can approve.
        f'<p style="font-size:13px;color:#666">This approval link is for you only; '
        f"please do not forward it.</p>"
        f"<p>Regards,<br>People &amp; Organization<br>{company_name}</p>")
    text = (f"Dear {approver_name}, {name} has submitted their resignation and needs your approval. "
            f"Last working day: {res.get('last_working_day') or '—'}.\n\nApprove: {approve_url}")
    return send_html_email(tenant_id, resignation_id, to_email, subject, html, text)


def send_exit_interview_email(tenant_id, resignation_id, to_email, *, employee_name,
                              jazzmin_url, company_name="JazzWorld"):
    """Sent to the employee once their resignation is approved — directs them to
    complete their exit interview on Jazzmin."""
    subject = "Your resignation is approved – please complete your exit interview"
    html = _shell(
        f"<p>Dear {employee_name},</p>"
        f"<p>Your resignation has been <b>approved</b> by your line manager / head of department.</p>"
        f"<p>As a final step, please complete your <b>exit interview</b> on <b>Jazzmin</b>. Your "
        f"candid feedback helps us keep improving the experience for everyone at {company_name}.</p>"
        f'<div style="text-align:center;margin:24px 0">'
        f"{_button(jazzmin_url, 'Start my exit interview', '#880939')}</div>"
        f'<p style="font-size:13px;color:#666">If the button does not open, paste this link into your '
        f'browser:<br><span style="word-break:break-all">{jazzmin_url}</span></p>'
        f"<p>Thank you for your contributions — we wish you all the very best.</p>"
        f"<p>Warm regards,<br>People &amp; Organization<br>{company_name}</p>")
    text = (f"Dear {employee_name}, your resignation has been approved. Please complete your exit "
            f"interview on Jazzmin: {jazzmin_url}\n\nThank you, and all the best.")
    return send_html_email(tenant_id, resignation_id, to_email, subject, html, text)


def send_requisition_approval_email(tenant_id, requisition_id, to_email, *, approver_name,
                                    req, approve_url, reject_url, company_name="Jazz"):
    """Requisition approval request with Approve / Reject buttons + a details block."""
    subject = f"[Approval needed] Requisition: {req.get('job_title')}"
    dept = req.get("department") or ""
    if req.get("sub_department"):
        dept = f"{dept} / {req['sub_department']}"
    from app.modules.talent_acquisition import vacancy
    v = vacancy.describe(req)
    rows = [
        ("Role", req.get("job_title")), ("Department", dept), ("Division", req.get("division")),
        ("Location", req.get("location")), ("Grade", req.get("grade")),
        ("People to hire", str(v["people_to_hire"])),
        ("Type of vacancy", v["vacancy_type_label"]),
    ]
    if v["replacement_reason_label"]:
        rows.append(("Reason for replacement", v["replacement_reason_label"]))
    if v["replacing"]:
        rows.append(("Replacing", v["replacing"]))
    rows += [("Employment type", req.get("worktype")), ("Hiring manager", req.get("hiring_manager"))]
    details = "".join(
        f'<tr><td style="padding:4px 14px 4px 0;color:#666">{k}</td>'
        f'<td style="padding:4px 0;font-weight:600">{v or "—"}</td></tr>' for k, v in rows)
    html = _shell(
        f"<p>Hello {approver_name},</p>"
        f"<p>A hiring requisition needs your approval.</p>"
        f'<table style="background:#f6f6f8;border-radius:8px;padding:8px 14px;margin:14px 0;'
        f'border-collapse:collapse">{details}</table>'
        f'<div style="text-align:center;margin:22px 0">'
        f"{_button(approve_url, '✓ Approve', '#16a34a')}"
        f"{_button(reject_url, '✕ Reject', '#dc2626')}</div>"
        f'<p style="font-size:13px;color:#666">Once all approvers sign off, the Job Posting '
        f"Agent publishes the role automatically. Job details &amp; the JD are added after "
        f"approval.</p>"
        f"<p>Regards,<br>Talent Acquisition System<br>{company_name}</p>")
    text = (f"Hello {approver_name}, a requisition for {req.get('job_title')} needs your approval.\n"
            f"Approve: {approve_url}\nReject: {reject_url}")
    return send_html_email(tenant_id, requisition_id, to_email, subject, html, text)


def send_jd_approval_email(tenant_id, requisition_id, to_email, *, approver_name,
                           req, approve_url, reject_url, company_name="Jazz"):
    """Approval request for the AI-generated Job Description, with the JD rendered
    inline and Approve / Reject buttons. Sent automatically after the requisition
    is approved — no manual JD authoring."""
    jd = req.get("jd") or {}
    title = jd.get("title") or req.get("job_title") or "the role"
    subject = f"[JD approval] {title}"

    def _lis(items):
        if isinstance(items, str):
            items = [items]
        return "".join(f'<li style="margin:3px 0">{x}</li>' for x in (items or []) if x)

    def _section(heading, items):
        body = _lis(items)
        if not body:
            return ""
        return (f'<p style="margin:14px 0 4px;font-weight:700;font-size:14px">{heading}</p>'
                f'<ul style="margin:0 0 4px 18px;padding:0;color:#333">{body}</ul>')

    intro = "".join(f'<p style="margin:6px 0;color:#333">{p}</p>'
                    for p in (jd.get("intro") or []) if p)
    jd_html = (
        f'<div style="background:#faf7fb;border:1px solid #eadff0;border-radius:10px;padding:16px 18px;margin:14px 0">'
        f'<p style="margin:0;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#8a3ea0">AI-generated Job Description</p>'
        f'<h2 style="margin:6px 0 2px;font-size:20px">{title}</h2>'
        f'<p style="margin:0 0 8px;color:#666">{jd.get("grade") or ""} · {jd.get("location") or req.get("location") or ""}</p>'
        + (f'<p style="margin:8px 0;font-style:italic;color:#8a3ea0">{jd.get("tagline")}</p>' if jd.get("tagline") else "")
        + intro
        + _section("What you'll own", jd.get("what_you_own"))
        + _section("Success looks like", jd.get("success_looks_like"))
        + _section("You're a strong fit if", jd.get("strong_fit_if"))
        + (f'<p style="margin:12px 0 0;color:#333">{jd.get("why_jazz")}</p>' if jd.get("why_jazz") else "")
        + '</div>'
    )
    html = _shell(
        f"<p>Hello {approver_name},</p>"
        f"<p>The requisition for <b>{title}</b> is approved, and the AI has drafted "
        f"the Job Description below from the line manager's brief. Please review and approve "
        f"it — once approved, the Job Posting Agent publishes the role automatically.</p>"
        f"{jd_html}"
        f'<div style="text-align:center;margin:22px 0">'
        f"{_button(approve_url, '✓ Approve JD', '#16a34a')}"
        f"{_button(reject_url, '✕ Reject JD', '#dc2626')}</div>"
        f"<p>Regards,<br>Talent Acquisition System<br>{company_name}</p>")
    text = (f"Hello {approver_name}, the AI-drafted JD for {title} needs your approval.\n"
            f"Approve: {approve_url}\nReject: {reject_url}")
    return send_html_email(tenant_id, requisition_id, to_email, subject, html, text)


def send_job_posted_email(tenant_id, requisition_id, to_email, *, recruiter_name, job_title,
                          requisition_id_label, hiring_manager, department, location,
                          linkedin_url, careers_url, ats_url, company_name="Jazz"):
    """Exact 'Job Posted – [Job Title] | [Requisition ID]' recruiter template."""
    subject = f"Job Posted – {job_title} | {requisition_id_label}"
    html = _shell(
        f"<p>Dear {recruiter_name},</p>"
        f"<p>The job requisition for <b>{job_title}</b> has been approved and posted successfully.</p>"
        f"<p>You can now access and manage the vacancy through the following channels:</p>"
        f'<div style="background:#f6f6f8;border-radius:8px;padding:14px;margin:12px 0">'
        f"Requisition ID: {requisition_id_label}<br>Hiring Manager: {hiring_manager}<br>"
        f"Department: {department}<br>Location: {location}</div>"
        f'<div style="text-align:center;margin:18px 0">'
        f"{_button(linkedin_url, 'View on LinkedIn', '#0a66c2')}"
        f"{_button(careers_url, 'View on Careers Website', '#0e7490')}"
        f"{_button(ats_url, 'Open in ATS', '#6b1f6b')}</div>"
        f"<p>Please proceed with candidate sourcing and management through the ATS.</p>"
        f"<p>Regards,<br>Talent Acquisition System<br>{company_name}</p>")
    text = (f"Dear {recruiter_name}, {job_title} ({requisition_id_label}) has been posted.\n"
            f"LinkedIn: {linkedin_url}\nCareers: {careers_url}\nATS: {ats_url}")
    return send_html_email(tenant_id, requisition_id, to_email, subject, html, text)


def send_requisition_to_hrbp_email(tenant_id, requisition_id, to_email, *, req, view_url,
                                   company_name="Jazz"):
    """Tell a division HRBP that a hiring manager raised a requisition for them to
    complete (interview panel, internal/external, application window) and post."""
    subject = f"[Action needed] New requisition from a hiring manager: {req.get('job_title')}"
    from app.modules.talent_acquisition import vacancy
    v = vacancy.describe(req)
    rows = [
        ("Role", req.get("job_title")), ("Division", req.get("division")),
        ("Department", req.get("department")), ("Location", req.get("location")),
        ("Grade", req.get("grade")), ("Type of vacancy", v["vacancy_type_label"]),
        ("Reporting manager", req.get("reporting_manager")),
        ("Target joining date", req.get("target_joining_date")),
        ("Application deadline", req.get("application_deadline")),
        ("Raised by", req.get("hiring_manager") or req.get("owner_email")),
    ]
    details = "".join(
        f'<tr><td style="padding:4px 14px 4px 0;color:#666">{k}</td>'
        f'<td style="padding:4px 0;font-weight:600">{val or "—"}</td></tr>' for k, val in rows)
    html = _shell(
        "<p>Hello,</p>"
        "<p>A hiring manager has raised a requisition for your division. Please review the "
        "details and the drafted job description, add the interview panel, choose whether the "
        "job is internal or external, set how long it should accept applications, and post it.</p>"
        f'<table style="background:#f6f6f8;border-radius:8px;padding:8px 14px;margin:14px 0;'
        f'border-collapse:collapse">{details}</table>'
        + (f'<div style="text-align:center;margin:22px 0">{_button(view_url, "View requisition", "#6b1f6b")}</div>'
           if view_url else "")
        + f"<p>Regards,<br>Talent Acquisition System<br>{company_name}</p>")
    text = (f"A hiring manager raised a requisition for {req.get('job_title')} "
            f"({req.get('division')}). Review and post it" + (f": {view_url}" if view_url else "."))
    return send_html_email(tenant_id, requisition_id, to_email, subject, html, text)


def send_job_posted_fanout(tenant_id, req, *, base_url=None, linkedin_url=None,
                           careers_url=None, ats_url=None):
    """Notify the hiring manager, the division's HRBP(s) and the division's TA /
    recruiter(s) that the job for this requisition has been posted."""
    import logging
    from app.core import config
    division = (req.get("division") or "").strip()
    app_base = (base_url or config.PUBLIC_APP_BASE_URL or "").rstrip("/")
    ats = ats_url or (f"{app_base}/talent-acquisition/{req['requisition_id']}" if app_base else "")
    recipients: list[str] = []
    for e in ([req.get("owner_email"), req.get("hiring_manager")]
              + config.HRBP_BY_DIVISION.get(division, [])
              + config.TA_BY_DIVISION.get(division, [])):
        e = (e or "").strip().lower()
        if "@" in e and e not in recipients:
            recipients.append(e)
    for to in recipients:
        try:
            send_job_posted_email(
                tenant_id, req["requisition_id"], to,
                recruiter_name="there", job_title=req.get("job_title"),
                requisition_id_label=req["requisition_id"],
                hiring_manager=req.get("hiring_manager") or req.get("owner_email") or "",
                department=req.get("department") or req.get("division") or "",
                location=req.get("location") or "",
                linkedin_url=linkedin_url or "", careers_url=careers_url or "", ats_url=ats)
        except Exception as exc:  # noqa: BLE001
            logging.getLogger("moxiv.ta").warning("posted fan-out to %s failed: %s", to, exc)


def send_invite_email(tenant_id, candidate_id, to_email, invite_link, job_title, base_url):
    subject = f"Your interview for {job_title}"
    body = (f"Hello,\n\nYou've been invited to an AI-led interview for {job_title}.\n"
            f"Start here: {base_url}{invite_link}\n\n"
            "You'll need your camera and microphone. Good luck!")
    return send_email(tenant_id, candidate_id, to_email, subject, body)


def send_offer_email(tenant_id, candidate_id, to_email, *, candidate_name, role_title, company_name="JazzWorld"):
    """Tell a selected candidate an offer is coming. Branded, and — like every
    send here — recorded on the candidate's communication log."""
    first = (candidate_name or "there").split(" ")[0]
    subject = f"Congratulations — your offer for {role_title} at {company_name}"
    html = _shell(
        f"<p>Dear {first},</p>"
        f"<p>Congratulations! Following your interviews, we are delighted to move you to the "
        f"<b>offer</b> stage for the <b>{role_title}</b> role at {company_name}.</p>"
        f"<p>Our Talent Acquisition team will be in touch shortly with your formal offer and the "
        f"next steps. If you have any questions in the meantime, simply reply to this email.</p>"
        f"<p>We're excited about the possibility of you joining us.</p>"
        f"<p>Warm regards,<br>Talent Acquisition<br>{company_name}</p>")
    text = (f"Dear {first}, congratulations! We're moving you to the offer stage for "
            f"{role_title} at {company_name}. Our team will share your formal offer and next steps shortly.")
    return send_html_email(tenant_id, candidate_id, to_email, subject, html, text)


def send_teams_invite_email(tenant_id, candidate_id, to_email, join_url, job_title, when=None):
    """Email the candidate the Microsoft Teams join link for a panel interview."""
    subject = f"Your panel interview for {job_title}"
    lines = [
        "Hello,",
        "",
        f"You've been invited to a panel interview for {job_title} on Microsoft Teams.",
        "",
        f"Join the meeting here: {join_url}",
    ]
    if when:
        lines += ["", f"Scheduled for: {when}"]
    lines += ["", "Please join at the scheduled time using a device with a working "
                  "camera and microphone. Good luck!"]
    return send_email(tenant_id, candidate_id, to_email, subject, "\n".join(lines))


# ── Interview scheduling (candidate self-schedule) ──────────────────────────
def send_internal_shortlist_manager_email(tenant_id, to_email, *, manager_name,
                                          employee_name, role_title, company_name="Jazz"):
    """Tell an internal candidate's CURRENT line manager that their team member has
    been shortlisted for an interview on another role, so there are no surprises."""
    subject = f"{employee_name} has been shortlisted for an interview – {role_title}"
    html = _shell(
        f"<p>Dear {manager_name or 'there'},</p>"
        f"<p>This is a courtesy note from the {company_name} Talent team. A member of "
        f"your team, <b>{employee_name}</b>, has been shortlisted for an interview for "
        f"the internal role <b>{role_title}</b>.</p>"
        f"<p>No action is needed from you right now. We are sharing this for visibility "
        f"as part of our internal mobility process; the Talent team will keep you "
        f"informed as the process progresses.</p>"
        f"<p>If you have any questions, please reach out to the Talent Acquisition team.</p>")
    text = (f"{employee_name} (your team) has been shortlisted for an interview for the "
            f"internal role {role_title}. Shared for visibility by the {company_name} Talent team.")
    return send_html_email(tenant_id, "internal_shortlist", to_email, subject, html, text=text)


def _panel_names(panel) -> str:
    """Comma-joined interviewer names from a panel of [{name,email}], e.g.
    'Ali Raza, Sara Ahmed' — empty string if the panel is unknown."""
    names = [p.get("name") for p in (panel or []) if p and p.get("name")]
    if not names:
        return ""
    if len(names) == 1:
        return names[0]
    return ", ".join(names[:-1]) + f" and {names[-1]}"


def send_interview_schedule_request_email(tenant_id, candidate_id, to_email, *,
                                          candidate_name, role_title, schedule_url,
                                          panel=None, company_name="Jazz"):
    """Ask the candidate to pick an interview slot from the panel's availability,
    via the slot-picker link."""
    subject = f"Schedule your interview – {role_title}"
    names = _panel_names(panel)
    rows = [("Role", role_title), ("Interview panel" if panel and len(panel) > 1
             else "Interviewer", names), ("Format", "Microsoft Teams (video)")]
    meet_line = (f"<p>You’ll be meeting <b>{names}</b>. " if names
                 else "<p>")
    html = _shell(
        f"<p style='font-size:17px;font-weight:600;margin:0 0 6px'>You’ve reached the "
        f"interview stage 🎉</p>"
        f"<p>Dear {candidate_name},</p>"
        f"<p>Congratulations — your application for <b>{role_title}</b> at {company_name} "
        f"has progressed to the interview stage.</p>"
        f"{_info_card(rows, heading='What you’re scheduling')}"
        f"{meet_line}Pick a time that suits you below. The slots shown are the panel’s "
        f"genuinely free times — choose one and your interview is confirmed instantly, "
        f"added to everyone’s calendar with a Microsoft Teams link, and you’ll get a "
        f"confirmation email.</p>"
        f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%">'
        f'<tr><td align="center" style="padding:10px 0 6px">'
        f"{_button(schedule_url, 'Choose your interview time')}</td></tr></table>"
        f'<p style="font-size:12px;color:#8a909c;margin-top:16px">If the button doesn’t '
        f'work, copy and paste this link into your browser:<br>'
        f'<a href="{schedule_url}" style="color:{_ACCENT};word-break:break-all">{schedule_url}</a></p>',
        preheader=f"Pick a time for your {role_title} interview — the panel’s available slots.")
    text = (f"Dear {candidate_name},\n\nCongratulations — your application for {role_title} "
            f"at {company_name} has reached the interview stage.\n"
            + (f"You'll be meeting {names}.\n" if names else "")
            + f"\nChoose an interview time here: {schedule_url}\n")
    return send_html_email(tenant_id, candidate_id, to_email, subject, html, text=text)


def send_interview_scheduled_email(tenant_id, candidate_id, to_email, *,
                                   candidate_name, role_title, interviewer_name,
                                   when_label, minutes, join_url, reschedule_url,
                                   rescheduled=False, panel=None, company_name="Jazz"):
    """Structured confirmation once a slot is chosen (or moved). Lists the full
    interview panel (everyone the candidate will meet), not just one name."""
    head = "Your interview has been rescheduled" if rescheduled else "Your interview is confirmed"
    subject = (f"Interview {'rescheduled' if rescheduled else 'confirmed'} – "
               f"{role_title} · {when_label}")
    names = _panel_names(panel) or interviewer_name
    multi = bool(panel and len(panel) > 1)
    rows = [
        ("Role", role_title),
        ("Interview panel" if multi else "Interviewer", names),
        ("Date & time", f"<b>{when_label}</b>"),
        ("Duration", f"{minutes} minutes"),
        ("Format", "Microsoft Teams (video call)"),
    ]
    join_btn = _button(join_url, "Join the Teams meeting", "#5059C9") if join_url else ""
    html = _shell(
        f"<p style='font-size:17px;font-weight:600;margin:0 0 6px;color:#1b7a3d'>"
        f"✓ {head}</p>"
        f"<p>Dear {candidate_name},</p>"
        f"<p>{head} for <b>{role_title}</b> at {company_name}. Here are the details — "
        f"the meeting is on everyone’s calendar, and you can join from the button below.</p>"
        f"{_info_card(rows)}"
        + (f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%">'
           f'<tr><td align="center" style="padding:6px 0 4px">{join_btn}</td></tr></table>'
           if join_btn else "")
        + f'<p style="font-size:13px;color:#6b7280;margin-top:16px">Need a different time? '
          f'You can reschedule here:<br>'
          f'<a href="{reschedule_url}" style="color:{_ACCENT};word-break:break-all">{reschedule_url}</a></p>'
          f"<p style='margin-top:14px'>Please join a few minutes early on a device with a "
          f"working camera and microphone. Good luck!</p>",
        preheader=f"{role_title} · {when_label} · with {names}")
    text = (f"{head} for {role_title}.\n"
            f"{'Panel' if multi else 'Interviewer'}: {names}\n"
            f"When: {when_label} ({minutes} min, Microsoft Teams)\nJoin: {join_url}\n"
            f"Reschedule: {reschedule_url}")
    return send_html_email(tenant_id, candidate_id, to_email, subject, html, text=text)
