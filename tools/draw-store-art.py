"""Steam store capsules for Dungeon Restaurant.

Usage: python3 tools/draw-store-art.py
Writes store/capsules/*.png from self-made art only:
  - assets/generated/art/title-scene.png (the game's own 320x180 pixel title scene)
  - tools/fonts/PixelifySans-Medium.ttf (SIL Open Font License, see PixelifySans-OFL.txt)
Pixel art is scaled by whole numbers with nearest neighbour so it stays crisp.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops

ROOT = Path(__file__).resolve().parent.parent
SCENE = Image.open(ROOT / "assets/generated/art/title-scene.png").convert("RGBA")
FONT = str(ROOT / "tools/fonts/PixelifySans-Medium.ttf")
OUT = ROOT / "store/capsules"
OUT.mkdir(parents=True, exist_ok=True)

GOLD_TOP = (255, 226, 140)
GOLD_BOTTOM = (240, 140, 50)
OUTLINE = (40, 20, 24)


def scene_cover(width, height, focus=(0.5, 0.55)):
    """Scale the scene by a whole number until it covers the box, then crop around focus."""
    scale = 1
    while SCENE.width * scale < width or SCENE.height * scale < height:
        scale += 1
    big = SCENE.resize((SCENE.width * scale, SCENE.height * scale), Image.NEAREST)
    left = int(min(max(big.width * focus[0] - width / 2, 0), big.width - width))
    top = int(min(max(big.height * focus[1] - height / 2, 0), big.height - height))
    return big.crop((left, top, left + width, top + height))


def vertical_shade(image, top_alpha, bottom_alpha, top_end=0.45, bottom_start=0.7):
    """Darken the top (where the logo sits) and the bottom edge."""
    shade = Image.new("L", image.size, 0)
    draw = ImageDraw.Draw(shade)
    h = image.height
    for y in range(h):
        t = y / h
        alpha = 0
        if t < top_end:
            alpha = top_alpha * (1 - t / top_end)
        elif t > bottom_start:
            alpha = bottom_alpha * (t - bottom_start) / (1 - bottom_start)
        draw.line([(0, y), (image.width, y)], fill=int(alpha))
    dark = Image.new("RGBA", image.size, (14, 8, 18, 255))
    return Image.composite(dark, image, shade)


def vignette(image, strength=150):
    mask = Image.new("L", image.size, 0)
    inset = int(min(image.size) * 0.08)
    ImageDraw.Draw(mask).ellipse([-inset, -inset, image.width + inset, image.height + inset], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(min(image.size) * 0.18))
    edge = ImageChops.invert(mask).point(lambda v: v * strength // 255)
    dark = Image.new("RGBA", image.size, (8, 4, 12, 255))
    return Image.composite(dark, image, edge)


def warm_glow(image, center, radius, alpha=110):
    glow = Image.new("RGBA", image.size, (0, 0, 0, 0))
    cx, cy = center
    ImageDraw.Draw(glow).ellipse([cx - radius, cy - radius * 0.6, cx + radius, cy + radius * 0.6],
                                 fill=(255, 150, 60, alpha))
    glow = glow.filter(ImageFilter.GaussianBlur(radius * 0.5))
    return Image.alpha_composite(image, glow)


def text_block(text, size, letter_spacing=0.04):
    """Gold gradient text with a hard pixel outline and a drop shadow, on transparency."""
    font = ImageFont.truetype(FONT, size)
    spacing = int(size * letter_spacing)
    widths = [font.getbbox(ch)[2] - font.getbbox(ch)[0] if ch != " " else size * 0.35 for ch in text]
    ascent, descent = font.getmetrics()
    pad = max(4, size // 6)
    width = int(sum(widths) + spacing * (len(text) - 1) + pad * 2)
    height = ascent + descent + pad * 2
    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)
    x = pad
    for ch, w in zip(text, widths):
        if ch != " ":
            draw.text((x - font.getbbox(ch)[0], pad), ch, font=font, fill=255)
        x += w + spacing
    bbox = mask.getbbox()
    mask = mask.crop((bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad))
    w, h = mask.size
    gradient = Image.new("RGBA", (w, h))
    gdraw = ImageDraw.Draw(gradient)
    for y in range(h):
        t = y / max(1, h - 1)
        gdraw.line([(0, y), (w, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(GOLD_TOP, GOLD_BOTTOM)) + (255,))
    outline_px = max(2, size // 14)
    outline = mask.filter(ImageFilter.MaxFilter(outline_px * 2 + 1))
    shadow_off = max(2, size // 12)
    block = Image.new("RGBA", (w + shadow_off, h + shadow_off), (0, 0, 0, 0))
    shadow = Image.new("RGBA", (w, h), (0, 0, 0, 170))
    block.paste(shadow, (shadow_off, shadow_off), outline)
    block.paste(Image.new("RGBA", (w, h), OUTLINE + (255,)), (0, 0), outline)
    block.paste(gradient, (0, 0), mask)
    # a one-pixel light rim along the top edge of each glyph reads as pixel-art bevel
    rim = ImageChops.subtract(mask, mask.transform(mask.size, Image.AFFINE, (1, 0, 0, 0, 1, -max(1, size // 40))))
    block.paste(Image.new("RGBA", (w, h), (255, 250, 220, 255)), (0, 0), rim.point(lambda v: 200 if v > 0 else 0))
    return block


def logo(width, stacked=True):
    """The game's name as a logo that fits the given width."""
    lines = ["DUNGEON", "RESTAURANT"] if stacked else ["DUNGEON RESTAURANT"]
    # Size the longest line to the width, then render the rest relative to it.
    size = 200
    probe = text_block(lines[-1], size)
    size = int(size * width / probe.width)
    blocks = [text_block(lines[0], int(size * (0.78 if stacked else 1)))] + ([text_block(lines[1], size)] if stacked else [])
    gap = int(size * 0.02)
    total_w = max(b.width for b in blocks)
    total_h = sum(b.height for b in blocks) + gap * (len(blocks) - 1)
    out = Image.new("RGBA", (total_w, total_h), (0, 0, 0, 0))
    y = 0
    for b in blocks:
        out.alpha_composite(b, ((total_w - b.width) // 2, y))
        y += b.height + gap
    return out


def place(canvas, image, cx, top):
    canvas.alpha_composite(image, (int(cx - image.width / 2), int(top)))


def capsule(name, width, height, logo_width, logo_top, focus=(0.5, 0.62), stacked=True, shade=(215, 120)):
    image = scene_cover(width, height, focus)
    image = vignette(image)
    image = vertical_shade(image, shade[0], shade[1])
    image = warm_glow(image, (width / 2, height * 0.72), width * 0.35, 60)
    mark = logo(int(logo_width), stacked)
    place(image, mark, width / 2, logo_top if logo_top >= 0 else (height - mark.height) / 2)
    image.convert("RGB").save(OUT / f"{name}.png", optimize=True)
    return image


capsule("header-capsule-920x430", 920, 430, 560, 22, focus=(0.5, 0.5))
capsule("small-capsule-462x174", 462, 174, 360, -1, focus=(0.5, 0.62), shade=(150, 120))
capsule("main-capsule-1232x706", 1232, 706, 720, 36, focus=(0.5, 0.5))
capsule("vertical-capsule-748x896", 748, 896, 600, 60, focus=(0.47, 0.62))
capsule("library-capsule-600x900", 600, 900, 480, 70, focus=(0.47, 0.62))

hero = scene_cover(3840, 1240, focus=(0.5, 0.62))
hero = vignette(hero, 120)
hero = warm_glow(hero, (1920, 900), 1300, 50)
hero.convert("RGB").save(OUT / "library-hero-3840x1240.png", optimize=True)

library_logo = Image.new("RGBA", (1280, 720), (0, 0, 0, 0))
mark = logo(1100)
place(library_logo, mark, 640, (720 - mark.height) / 2)
library_logo.save(OUT / "library-logo-1280x720.png", optimize=True)

icon = Image.open(ROOT / "desktop/icon.png").convert("RGBA").resize((184, 184), Image.LANCZOS)
icon.save(OUT / "community-icon-184x184.png", optimize=True)
print("\n".join(sorted(p.name for p in OUT.glob("*.png"))))
