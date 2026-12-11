"""던전식당 UI 아트(9-slice 틀·버튼·양피지·배경 무늬·로고)를 코드로 직접 그린다.

외부 이미지나 생성형 AI 없이 이 저장소에서 만든 픽셀 아트다. 결과는 assets/ui-art/*.png로
저장되고 CSS(border-image·background)가 2배·3배로 확대해 쓴다(image-rendering: pixelated).
같은 코드를 다시 돌리면 같은 그림이 나오도록 난수 대신 좌표 해시만 쓴다.

사용법: python3 tools/draw-ui-art.py
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "ui-art"

# ------------------------------------------------------------------ 팔레트
OUTLINE = "#140c0a"
WOOD = ["#2e1b10", "#3b2416", "#4d301c", "#5c3a22", "#6e4529", "#7d5230", "#9a6a3c"]
BRASS = {"shadow": "#5e3d14", "dark": "#875c21", "mid": "#b8862f", "light": "#e2b14f", "shine": "#ffe6a3"}
EMBER = {"lip": "#5a2210", "dark": "#97401a", "mid": "#d0682a", "light": "#f0934a", "shine": "#ffd08a"}
PAPER = {"edge": "#7a5a33", "burn": "#a8834d", "dark": "#cdb07a", "mid": "#e2c995", "light": "#efdcb2"}
STONE = {"mortar": "#100f15", "dark": "#1a1920", "mid": "#212029", "light": "#2a2833", "top": "#34313d"}


def rgba(hex_color, alpha=255):
    value = int(hex_color.lstrip("#"), 16)
    return ((value >> 16) & 255, (value >> 8) & 255, value & 255, alpha)


def h(*values):
    """좌표 해시 → [0,1). 같은 입력이면 항상 같은 값."""
    x = 2166136261
    for v in values:
        x ^= v & 0xFFFFFFFF
        x = (x * 16777619) & 0xFFFFFFFF
        x ^= x >> 13
    return (x & 0xFFFFFF) / 0x1000000


class Canvas:
    def __init__(self, width, height):
        self.img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        self.w, self.h = width, height

    def put(self, x, y, color, alpha=255):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.img.putpixel((x, y), rgba(color, alpha))

    def rect(self, x, y, w, hgt, color, alpha=255):
        for yy in range(y, y + hgt):
            for xx in range(x, x + w):
                self.put(xx, yy, color, alpha)

    def save(self, name):
        OUT.mkdir(parents=True, exist_ok=True)
        self.img.save(OUT / name, optimize=True)
        print(f"wrote assets/ui-art/{name} {self.w}x{self.h}")


def edge_info(x, y, w, hgt):
    """가장자리까지 거리와 그 가장자리 쪽(top/bottom/left/right)."""
    sides = {"top": y, "left": x, "bottom": hgt - 1 - y, "right": w - 1 - x}
    side = min(sides, key=sides.get)
    return sides[side], side


# ------------------------------------------------------------------ 나무+놋쇠 틀
def wood_frame(size, border, corner_plate, name, inner="#1c140f", plank=True):
    """바깥 테두리 → 놋쇠 띠 → 나무 띠 → 안쪽 그림자. 모서리에 놋쇠 판과 리벳."""
    c = Canvas(size, size)
    for y in range(size):
        for x in range(size):
            d, side = edge_info(x, y, size, size)
            lit = side in ("top", "left")
            if d == 0:
                c.put(x, y, OUTLINE)
            elif d == 1:
                c.put(x, y, BRASS["light"] if lit else BRASS["dark"])
            elif d == 2:
                c.put(x, y, BRASS["mid"] if lit else BRASS["shadow"])
            elif d == 3:
                c.put(x, y, OUTLINE)
            elif d < border - 2:
                along = x if side in ("top", "bottom") else y
                across = d
                grain = h(along // 3, across, 7 if side in ("top", "bottom") else 11)
                shade = 3 + (1 if lit else 0) + (1 if grain > 0.72 else 0) - (1 if grain < 0.18 else 0)
                if across == 4:
                    shade += 1
                c.put(x, y, WOOD[max(0, min(len(WOOD) - 1, shade))])
            elif d == border - 2:
                c.put(x, y, WOOD[0])
            elif d == border - 1:
                c.put(x, y, OUTLINE)
            else:
                if plank:
                    seam = (y % 12 == 0)
                    tone = 1 if h(x // 8, y // 12) > 0.5 else 0
                    c.put(x, y, "#140e0b" if seam else (inner if tone == 0 else "#20170f"))
                else:
                    c.put(x, y, inner)
    # 모서리 놋쇠 판
    p = corner_plate
    for cx, cy in ((0, 0), (size - p, 0), (0, size - p), (size - p, size - p)):
        for y in range(p):
            for x in range(p):
                edge = x == 0 or y == 0 or x == p - 1 or y == p - 1
                if edge:
                    c.put(cx + x, cy + y, OUTLINE)
                elif x == 1 or y == 1:
                    c.put(cx + x, cy + y, BRASS["shine"] if (x == 1 and y == 1) else BRASS["light"])
                elif x == p - 2 or y == p - 2:
                    c.put(cx + x, cy + y, BRASS["shadow"])
                else:
                    c.put(cx + x, cy + y, BRASS["mid"])
        # 리벳
        rx, ry = cx + p // 2 - 1, cy + p // 2 - 1
        c.rect(rx, ry, 2, 2, BRASS["shadow"])
        c.put(rx, ry, BRASS["shine"])
    c.save(name)


# ------------------------------------------------------------------ 버튼
def button(name, palette, pressed=False, size=16):
    """위 하이라이트, 몸통, 아래 입술(그림자). 눌린 상태는 입술 없이 한 칸 내려앉는다."""
    c = Canvas(size, size)
    lip = 0 if pressed else 3
    top = 1 if not pressed else 2
    for y in range(size):
        for x in range(size):
            corner = (x in (0, size - 1)) and (y in (0, size - 1))
            if corner:
                continue
            if x == 0 or x == size - 1 or y == 0 or y == size - 1:
                c.put(x, y, OUTLINE)
                continue
            if pressed and y == 1:
                c.put(x, y, palette["lip"])
                continue
            body_bottom = size - 1 - lip
            if y >= body_bottom:
                c.put(x, y, palette["lip"] if y > body_bottom else palette["dark"])
            elif y == top:
                c.put(x, y, palette["shine"] if 2 <= x <= size - 3 else palette["light"])
            elif y == top + 1:
                c.put(x, y, palette["light"])
            elif x == 1:
                c.put(x, y, palette["light"])
            elif x == size - 2:
                c.put(x, y, palette["dark"])
            else:
                c.put(x, y, palette["mid"])
    c.save(name)


WOOD_BUTTON = {"lip": "#1e120b", "dark": "#3b2416", "mid": "#5c3a22", "light": "#7d5230", "shine": "#a8784a"}
STONE_BUTTON = {"lip": "#0c0b10", "dark": "#1d1b24", "mid": "#2b2834", "light": "#3b3746", "shine": "#575166"}


# ------------------------------------------------------------------ 양피지
def parchment(name, size=48, border=12):
    """찢긴 가장자리와 그을린 테두리가 있는 양피지. 가운데는 반복해도 이음매가 안 보이게 고르게."""
    c = Canvas(size, size)
    for y in range(size):
        for x in range(size):
            d, side = edge_info(x, y, size, size)
            along = x if side in ("top", "bottom") else y
            ragged = 1 if h(along, 3, side == "top") > 0.55 else 0
            ragged += 1 if h(along // 2, 5) > 0.85 else 0
            if d < ragged:
                continue
            depth = d - ragged
            n = h(x, y, 17)
            if depth == 0:
                color = PAPER["edge"]
            elif depth == 1:
                color = PAPER["burn"]
            elif depth < 4:
                color = PAPER["dark"] if n > 0.35 else PAPER["burn"]
            else:
                color = PAPER["light"] if n > 0.82 else PAPER["mid"] if n > 0.12 else PAPER["dark"]
            c.put(x, y, color)
    c.save(name)


# ------------------------------------------------------------------ 배경 무늬
def stone_wall(name, w=64, hgt=48):
    """어두운 돌벽 반복 무늬. 대비를 낮게 둬서 글자 뒤에 깔려도 시끄럽지 않게."""
    c = Canvas(w, hgt)
    row_h = 12
    for y in range(hgt):
        row = y // row_h
        offset = 0 if row % 2 == 0 else 16
        for x in range(w):
            bx = (x + offset) % 32
            by = y % row_h
            brick = ((x + offset) // 32, row)
            if by == row_h - 1 or bx == 31:
                c.put(x, y, STONE["mortar"])
                continue
            tone = h(*brick, 3)
            base = STONE["mid"] if tone > 0.45 else STONE["dark"] if tone < 0.2 else STONE["light"]
            if by == 0:
                base = STONE["top"] if tone > 0.45 else STONE["light"]
            elif by == row_h - 2:
                base = STONE["dark"]
            if h(x, y, 9) > 0.93:
                base = STONE["dark"]
            c.put(x, y, base)
    c.save(name)


def dark_planks(name, w=64, hgt=64):
    """패널 안쪽에 까는 어두운 나무 판. 세로 판자, 결은 해시로."""
    c = Canvas(w, hgt)
    tones = ["#17110d", "#1b140f", "#1f1711", "#231a13"]
    for x in range(w):
        plank = x // 16
        for y in range(hgt):
            px = x % 16
            if px == 15:
                c.put(x, y, "#0e0a08")
                continue
            seam_y = int(h(plank, 1) * hgt)
            if y == seam_y:
                c.put(x, y, "#0e0a08")
                continue
            t = int(h(plank, 2) * 3)
            grain = h(plank, x, y // 5) > 0.86
            if px == 0:
                t = min(3, t + 1)
            c.put(x, y, tones[max(0, t - 1)] if grain else tones[t])
    c.save(name)


def divider(name, w=96, hgt=7):
    """섹션 사이 장식 줄: 가운데 놋쇠 마름모, 양쪽으로 가늘어지는 선."""
    c = Canvas(w, hgt)
    mid = w // 2
    cy = hgt // 2
    for x in range(w):
        dist = abs(x - mid)
        if dist > 4:
            fade = 255 - int(200 * dist / mid)
            c.put(x, cy, BRASS["mid"], max(40, fade))
            c.put(x, cy + 1, OUTLINE, max(30, fade // 2))
    for dy in range(-3, 4):
        span = 3 - abs(dy)
        for dx in range(-span, span + 1):
            color = BRASS["shine"] if dx <= 0 and dy <= 0 else BRASS["light"] if dx <= 0 else BRASS["dark"]
            if abs(dx) == span:
                color = OUTLINE
            c.put(mid + dx, cy + dy, color)
    c.save(name)


def ticket_pin(name):
    """주문 쪽지를 꽂는 놋쇠 압정 (7×7)."""
    c = Canvas(7, 7)
    rows = ["..###..", ".#abb#.", "#abbbc#", "#bbbcc#", "#bbccd#", ".#cdd#.", "..###.."]
    colors = {"#": OUTLINE, "a": BRASS["shine"], "b": BRASS["light"], "c": BRASS["mid"], "d": BRASS["dark"]}
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch in colors:
                c.put(x, y, colors[ch])
    c.save(name)


# ------------------------------------------------------------------ 로고
# 한글 "던전 식당"을 손으로 찍은 픽셀 글자. 각 글자는 13×15 격자, 획 굵기 2.
# '#'만 칠하고 나머지는 비운다. 아래에서 외곽선·그림자·불빛 그라데이션을 입힌다.
HANGUL_GLYPHS = {
    "던": [
        "######...##..",
        "######...##..",
        "##.......##..",
        "##.....####..",
        "######.####..",
        "######...##..",
        ".........##..",
        ".........##..",
        ".............",
        "##...........",
        "##...........",
        "##...........",
        "###########..",
        "###########..",
        ".............",
    ],
    "전": [
        "######...##..",
        "######...##..",
        "..##.....##..",
        ".####..####..",
        "##..##.####..",
        "#....#...##..",
        ".........##..",
        ".........##..",
        ".............",
        "##...........",
        "##...........",
        "##...........",
        "###########..",
        "###########..",
        ".............",
    ],
    "식": [
        "...##....##..",
        "...##....##..",
        "..####...##..",
        ".##..##..##..",
        "##....##.##..",
        "#......#.##..",
        ".........##..",
        ".........##..",
        ".............",
        "##########...",
        "##########...",
        "........##...",
        "........##...",
        "........##...",
        ".............",
    ],
    "당": [
        "######...##..",
        "######...##..",
        "##.......####",
        "##.......####",
        "######...##..",
        "######...##..",
        ".........##..",
        ".............",
        "...#####.....",
        "..##...##....",
        ".##.....##...",
        ".##.....##...",
        "..##...##....",
        "...#####.....",
        ".............",
    ],
}


def logo_from_mask(mask_rows, name, scale=1):
    """1비트 글자 마스크에 2칸 외곽선, 아래 그림자, 위→아래 불빛 그라데이션을 입힌다."""
    mh = len(mask_rows)
    mw = len(mask_rows[0])
    pad = 3
    w, hgt = mw + pad * 2, mh + pad * 2 + 2
    filled = [[False] * w for _ in range(hgt)]
    for y, row in enumerate(mask_rows):
        for x, ch in enumerate(row):
            if ch == "#":
                filled[y + pad][x + pad] = True
    c = Canvas(w, hgt)

    def near(x, y, r):
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                if abs(dx) + abs(dy) > r + (1 if r > 1 else 0):
                    continue
                yy, xx = y + dy, x + dx
                if 0 <= yy < hgt and 0 <= xx < w and filled[yy][xx]:
                    return True
        return False

    # 그림자(아래로 2칸) → 바깥 외곽선 → 놋쇠 안쪽 테두리 → 글자 몸통
    for y in range(hgt):
        for x in range(w):
            if y >= 2 and near(x, y - 2, 1):
                c.put(x, y, "#2a1208")
    for y in range(hgt):
        for x in range(w):
            if near(x, y, 1):
                c.put(x, y, OUTLINE)
    gradient = ["#fff1c4", "#ffe08a", "#ffd062", "#f6b445", "#ec9a3a", "#de7d30", "#c9622a"]
    top = pad
    bottom = pad + mh - 1
    for y in range(hgt):
        for x in range(w):
            if not filled[y][x]:
                continue
            t = (y - top) / max(1, bottom - top)
            color = gradient[min(len(gradient) - 1, int(t * len(gradient)))]
            # 획의 위쪽 가장자리는 밝게, 아래쪽은 어둡게 해서 두께감을 준다.
            if y > 0 and not filled[y - 1][x]:
                color = "#fff6d8"
            elif y + 1 < hgt and not filled[y + 1][x]:
                color = "#9c4318"
            c.put(x, y, color)
    if scale != 1:
        c.img = c.img.resize((w * scale, hgt * scale), Image.NEAREST)
        c.w, c.h = c.img.size
    c.save(name)


def hangul_logo(text, name):
    rows = [""] * 15
    for i, ch in enumerate(text):
        glyph = HANGUL_GLYPHS.get(ch)
        if glyph is None:  # 띄어쓰기
            rows = [r + "." * 6 for r in rows]
            continue
        rows = [r + g + (".." if i < len(text) - 1 else "") for r, g in zip(rows, glyph)]
    logo_from_mask(rows, name)


def latin_logo(text, name, font_path, size):
    """OFL 픽셀 글꼴을 안티에일리어싱 없이 찍어 같은 장식을 입힌다."""
    from PIL import ImageDraw, ImageFont

    font = ImageFont.truetype(str(font_path), size)
    probe = Image.new("1", (size * len(text), size * 2), 0)
    draw = ImageDraw.Draw(probe)
    draw.fontmode = "1"
    draw.text((0, 0), text, font=font, fill=1)
    box = probe.getbbox()
    probe = probe.crop(box)
    rows = ["".join("#" if probe.getpixel((x, y)) else "." for x in range(probe.width)) for y in range(probe.height)]
    logo_from_mask(rows, name)


def main():
    wood_frame(32, 10, 8, "frame-wood.png")
    wood_frame(40, 12, 10, "frame-stage.png", inner="#0d0b10", plank=False)
    button("button-ember.png", EMBER)
    button("button-ember-pressed.png", EMBER, pressed=True)
    button("button-wood.png", WOOD_BUTTON)
    button("button-wood-pressed.png", WOOD_BUTTON, pressed=True)
    button("button-stone.png", STONE_BUTTON)
    parchment("parchment.png")
    stone_wall("bg-stone.png")
    dark_planks("bg-planks.png")
    divider("divider.png")
    ticket_pin("pin.png")
    hangul_logo("던전 식당", "logo-ko.png")
    latin_logo("DUNGEON RESTAURANT", "logo-en.png", ROOT / "assets" / "fonts" / "Silkscreen-Regular.ttf", 16)


if __name__ == "__main__":
    main()
