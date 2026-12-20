"""Draw the release 1 architecture diagram used in architecture.md.

Run:  python3 docs/architecture_diagram.py [output.png]
Writes architecture_diagram.png next to this file unless a path is given.

Needs only Pillow and the Noto Sans (or DejaVu Sans) fonts. Every box,
module and numbered arrow here must match docs/architecture.md: the
numbers on the arrows are the rows of its "What passes between them" table.
"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

SCALE = 2                      # draw at 2x so the image stays sharp when shrunk
WIDTH, HEIGHT = 1140, 785      # logical size in pixels

# Colours: blue = parts we run, grey = outside systems, red = outside Jazz.
OURS_FILL, OURS_LINE, OURS_TEXT = "#dbeafe", "#1e40af", "#0b1b3f"
PILL_FILL, PILL_LINE = "#ffffff", "#93c5fd"
EXT_FILL, EXT_LINE, EXT_TEXT = "#f3f4f6", "#4b5563", "#111827"
AI_FILL, AI_LINE = "#fef2f2", "#b91c1c"
ZONE_FILL, ZONE_LINE = "#f8fafc", "#1e40af"
ARROW, MUTED = "#374151", "#4b5563"

FONT_DIRS = ["/usr/share/fonts/truetype/noto/", "/usr/share/fonts/truetype/dejavu/"]
FONT_FILES = {
    "regular": ["NotoSans-Regular.ttf", "DejaVuSans.ttf"],
    "bold": ["NotoSans-Bold.ttf", "DejaVuSans-Bold.ttf"],
    "semibold": ["NotoSans-SemiBold.ttf", "DejaVuSans-Bold.ttf"],
}


def font(weight, size):
    for name in FONT_FILES[weight]:
        for folder in FONT_DIRS:
            path = Path(folder) / name
            if path.exists():
                return ImageFont.truetype(str(path), int(size * SCALE))
    return ImageFont.load_default()


def s(*values):
    """Logical pixels to image pixels."""
    return [v * SCALE for v in values]


class Canvas:
    def __init__(self):
        self.img = Image.new("RGB", (WIDTH * SCALE, HEIGHT * SCALE), "white")
        self.d = ImageDraw.Draw(self.img)

    # ---- text -----------------------------------------------------------
    def text_size(self, text, f):
        left, top, right, bottom = self.d.textbbox((0, 0), text, font=f)
        return (right - left) / SCALE, (bottom - top) / SCALE

    def text(self, x, y, text, f, fill, anchor="la"):
        self.d.text(s(x, y), text, font=f, fill=fill, anchor=anchor)

    def lines(self, cx, top, rows, fill):
        """Centred lines of (text, font); returns the y below the last one."""
        y = top
        for text, f in rows:
            self.text(cx, y, text, f, fill, anchor="ma")
            y += f.size / SCALE * 1.35
        return y

    # ---- shapes ---------------------------------------------------------
    def box(self, x0, y0, x1, y1, fill, line, width=1.5, radius=10, dashed=False):
        self.d.rounded_rectangle(s(x0, y0, x1, y1), radius=radius * SCALE, fill=fill,
                                 outline=None if dashed else line, width=int(width * SCALE))
        if dashed:
            r = radius
            for a, b in [((x0 + r, y0), (x1 - r, y0)), ((x0 + r, y1), (x1 - r, y1)),
                         ((x0, y0 + r), (x0, y1 - r)), ((x1, y0 + r), (x1, y1 - r))]:
                self.dashed(a, b, line, width)
            for (cx, cy, start) in [(x0 + r, y0 + r, 180), (x1 - r, y0 + r, 270),
                                    (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90)]:
                self.d.arc(s(cx - r, cy - r, cx + r, cy + r), start, start + 90,
                           fill=line, width=int(width * SCALE))

    def cylinder(self, x0, y0, x1, y1, fill, line, width=1.5):
        lip = 9
        w = int(width * SCALE)
        self.d.rectangle(s(x0, y0 + lip, x1, y1 - lip), fill=fill)
        self.d.ellipse(s(x0, y1 - 2 * lip, x1, y1), fill=fill, outline=line, width=w)
        self.d.rectangle(s(x0 + 1, y0 + lip, x1 - 1, y1 - lip), fill=fill)
        self.d.line(s(x0, y0 + lip, x0, y1 - lip), fill=line, width=w)
        self.d.line(s(x1, y0 + lip, x1, y1 - lip), fill=line, width=w)
        self.d.ellipse(s(x0, y0, x1, y0 + 2 * lip), fill=fill, outline=line, width=w)
        return y0 + 2 * lip  # top of the usable text area

    # ---- lines and arrows -----------------------------------------------
    def dashed(self, a, b, colour, width=1.5, dash=7, gap=5):
        (xa, ya), (xb, yb) = a, b
        length = ((xb - xa) ** 2 + (yb - ya) ** 2) ** 0.5
        if length == 0:
            return
        ux, uy = (xb - xa) / length, (yb - ya) / length
        pos = 0.0
        while pos < length:
            end = min(pos + dash, length)
            self.d.line(s(xa + ux * pos, ya + uy * pos, xa + ux * end, ya + uy * end),
                        fill=colour, width=int(width * SCALE))
            pos = end + gap

    def head(self, tip, frm, colour):
        (xt, yt), (xf, yf) = tip, frm
        length = ((xt - xf) ** 2 + (yt - yf) ** 2) ** 0.5
        ux, uy = (xt - xf) / length, (yt - yf) / length
        size, half = 10, 5
        bx, by = xt - ux * size, yt - uy * size
        pts = [(xt, yt), (bx - uy * half, by + ux * half), (bx + uy * half, by - ux * half)]
        self.d.polygon([(x * SCALE, y * SCALE) for x, y in pts], fill=colour)

    def arrow(self, points, both=False, dashed=False, colour=ARROW, width=1.6):
        for a, b in zip(points, points[1:]):
            if dashed:
                self.dashed(a, b, colour, width)
            else:
                self.d.line(s(*a, *b), fill=colour, width=int(width * SCALE))
        self.head(points[-1], points[-2], colour)
        if both:
            self.head(points[0], points[1], colour)

    def badge(self, x, y, number, label_rows=(), side="above"):
        """Numbered circle on an arrow, with a short label beside it."""
        f_num, f_lab = font("bold", 11), font("regular", 11.5)
        r = 9.5
        self.d.ellipse(s(x - r, y - r, x + r, y + r), fill=ARROW)
        self.text(x, y + 0.5, str(number), f_num, "white", anchor="mm")
        if not label_rows:
            return
        line_h = 14.5
        widths = [self.text_size(t, f_lab)[0] for t in label_rows]
        w, h = max(widths), line_h * len(label_rows)
        if side == "above":
            x0, y0 = x - w / 2, y - r - 4 - h
        elif side == "below":
            x0, y0 = x - w / 2, y + r + 4
        elif side == "right":
            x0, y0 = x + r + 5, y - h / 2
        else:  # left
            x0, y0 = x - r - 5 - w, y - h / 2
        self.d.rectangle(s(x0 - 2, y0 - 1, x0 + w + 2, y0 + h), fill="white")
        for i, t in enumerate(label_rows):
            self.text(x0 + (w - widths[i]) / 2, y0 + i * line_h, t, f_lab, MUTED)


def draw(out_path):
    c = Canvas()
    title, sub = font("bold", 17), font("regular", 12)
    name, detail = font("bold", 14.5), font("regular", 12)
    pill_name, pill_detail = font("semibold", 12), font("regular", 10.8)
    caption = font("bold", 10.5)

    c.text(20, 18, "Release 1 (Goals): system architecture", title, OURS_TEXT)
    c.text(WIDTH - 20, 22, "Draft, 5 Oct 2026  ·  numbers match the table in architecture.md",
           sub, MUTED, anchor="ra")

    # ---- the parts we run ----------------------------------------------
    c.box(220, 64, 850, 688, ZONE_FILL, ZONE_LINE, width=1.4, radius=14)
    c.text(236, 74, "PARTS WE RUN  ·  inside Jazz's infrastructure  ·  OpenShift + dedicated PostgreSQL server",
           caption, ZONE_LINE)

    # Web app
    c.box(270, 108, 560, 196, OURS_FILL, OURS_LINE)
    c.lines(415, 120, [("Web app", name),
                       ("Next.js · shadcn/ui · TanStack Table", detail),
                       ("screens only · desktop and phone", detail)], OURS_TEXT)

    # Backend, with its release 1 modules
    bx0, by0, bx1, by1 = 270, 258, 810, 508
    c.box(bx0, by0, bx1, by1, OURS_FILL, OURS_LINE, width=2)
    c.text(bx0 + 14, by0 + 10, "Backend", name, OURS_TEXT)
    c.text(bx0 + 84, by0 + 13, "FastAPI · SQLAlchemy 2.0  —  every rule, every check, every write",
           detail, OURS_TEXT)

    rows = [
        ("GOALS", [("Goals and KPIs", "cascade · weights · agree"),
                   ("Scorecards", "CEO and CXO entry"),
                   ("Goal Agent", "KPI draft · 3 parents")]),
        ("PLATFORM", [("Access", "scope checks"),
                      ("Workflow *", "states · approvers"),
                      ("Audit log", "tamper-evident"),
                      ("Settings", "run-time values"),
                      ("Notifications", "in-app · Teams")]),
        ("CONNECTORS", [("Model gateway *", "the only AI caller"),
                        ("People data", "read-only connector"),
                        ("Teams bot", "software open"),
                        ("ENABLE import", "one-off load")]),
    ]
    pad, gap, pill_h, y = 14, 8, 38, by0 + 42
    for label, pills in rows:
        c.text(bx0 + pad, y, label, caption, OURS_LINE)
        y += 15
        n = len(pills)
        pw = (bx1 - bx0 - 2 * pad - (n - 1) * gap) / n
        for i, (nm, dt) in enumerate(pills):
            px = bx0 + pad + i * (pw + gap)
            c.box(px, y, px + pw, y + pill_h, PILL_FILL, PILL_LINE, width=1.2, radius=7)
            c.lines(px + pw / 2, y + 4, [(nm, pill_name), (dt, pill_detail)], OURS_TEXT)
        y += pill_h + 18

    # Database and worker
    top = c.cylinder(270, 560, 540, 662, OURS_FILL, OURS_LINE)
    c.lines(405, top + 2, [("Our database", name), ("dedicated PostgreSQL server", detail),
                           ("data · job queue · audit log", detail)], OURS_TEXT)
    c.box(600, 564, 810, 658, OURS_FILL, OURS_LINE)
    c.lines(705, 574, [("Background worker", name), ("Procrastinate · backend code", detail),
                       ("scheduled and queued jobs", detail)], OURS_TEXT)

    # ---- outside systems ------------------------------------------------
    c.box(20, 96, 170, 168, EXT_FILL, EXT_LINE)
    c.lines(95, 102, [("People at", name), ("JazzWorld", name),
                      ("all roles", detail)], EXT_TEXT)
    c.box(20, 330, 170, 440, EXT_FILL, EXT_LINE)
    c.lines(95, 345, [("Microsoft 365", name), ("Entra ID sign-in", detail),
                      ("Teams", detail)], EXT_TEXT)

    c.box(920, 104, 1120, 186, EXT_FILL, EXT_LINE)
    c.lines(1020, 116, [("ENABLE", name), ("export of past goals", detail),
                        ("(not yet received)", detail)], EXT_TEXT)
    c.box(920, 262, 1120, 352, AI_FILL, AI_LINE, width=1.6, dashed=True)
    c.lines(1020, 272, [("AI API", name), ("external · provider open", detail),
                        ("outside Jazz's infrastructure", detail)], AI_LINE)
    top = c.cylinder(920, 420, 1120, 524, EXT_FILL, EXT_LINE)
    c.lines(1020, top + 2, [("User records", name), ("database", name),
                            ("existing · read-only", detail)], EXT_TEXT)

    # ---- numbered flows (rows of the table in architecture.md) ----------
    c.arrow([(170, 132), (270, 132)])                                    # 1
    c.badge(220, 132, 1, ["browser,", "phone"], side="above")
    c.arrow([(48, 168), (48, 330)])                                      # 2
    c.badge(48, 252, 2, ["Teams"], side="right")
    c.arrow([(270, 184), (142, 184), (142, 330)])                        # 3
    c.badge(142, 252, 3, ["sign-in"], side="right")
    c.arrow([(415, 196), (415, 258)])                                    # 4
    c.badge(415, 227, 4, ["REST API calls", "with the token"], side="right")
    c.arrow([(170, 400), (270, 400)], both=True)                         # 5
    c.badge(220, 400, 5, ["token check,", "bot messages"], side="above")
    c.arrow([(405, 508), (405, 560)], both=True)                         # 6
    c.badge(405, 534, 6, ["read, write,", "queue jobs"], side="right")
    c.arrow([(540, 611), (600, 611)], both=True)                         # 7
    c.badge(570, 611, 7, ["jobs"], side="above")
    c.arrow([(810, 307), (920, 307)], both=True)                         # 8
    c.badge(865, 307, 8, ["goal text out,", "draft back"], side="above")
    c.arrow([(920, 472), (810, 472)])                                    # 9
    c.badge(865, 472, 9, ["people data", "(read-only)"], side="above")
    c.arrow([(1020, 524), (1020, 611), (810, 611)])                      # 10
    c.badge(915, 611, 10, ["daily access", "map refresh"], side="above")
    c.arrow([(705, 658), (705, 712), (95, 712), (95, 440)])              # 11
    c.badge(400, 712, 11, ["Teams nudges"], side="below")
    c.arrow([(920, 145), (700, 145), (700, 258)], dashed=True)           # 12
    c.badge(810, 145, 12, ["past goals, once"], side="above")

    # ---- legend -----------------------------------------------------------
    f_leg = font("regular", 11.5)
    y, x = 756, 20
    c.box(x, y, x + 22, y + 14, OURS_FILL, OURS_LINE, width=1.2, radius=3)
    c.text(x + 28, y, "part we run", f_leg, MUTED)
    x += 120
    c.box(x, y, x + 22, y + 14, EXT_FILL, EXT_LINE, width=1.2, radius=3)
    c.text(x + 28, y, "outside system", f_leg, MUTED)
    x += 135
    c.box(x, y, x + 22, y + 14, AI_FILL, AI_LINE, width=1.2, radius=3, dashed=True)
    c.text(x + 28, y, "data leaves Jazz's infrastructure", f_leg, MUTED)
    x += 240
    c.arrow([(x, y + 7), (x + 34, y + 7)], dashed=True)
    c.text(x + 42, y, "proposed or one-off flow", f_leg, MUTED)
    x += 205
    c.text(x, y, "*  from the Developer BRD only", f_leg, MUTED)

    c.img.save(out_path, optimize=True)
    return out_path


if __name__ == "__main__":
    default = Path(__file__).resolve().with_name("architecture_diagram.png")
    print(draw(Path(sys.argv[1]) if len(sys.argv) > 1 else default))
