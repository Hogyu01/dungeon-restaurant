"""효과음 합성. 배경음악과 같은 악기 팔레트(하프·오르골·마림바·종)를 써서 소리 결이 맞는다.

모두 모노 44.1 kHz. 짧고, 앞뒤가 0에서 시작·끝나며, 2–5 kHz를 세게 찌르지 않도록
고음 성분은 짧게 사그라들게 만들었다.
"""
import numpy as np
from dsp import SR, rng, lowpass, highpass, bandpass, exp_decay, fade_edges, make_ir, convolve_linear, midi_to_hz, peq, undb
from instruments import bar_partials, harp, celesta, musicbox, glock, bell, marimba, pizz, woodblock, accordion, flute, ks
from score import name_to_midi


def _t(n):
    return np.arange(n) / SR


def hz(name):
    return float(midi_to_hz(name_to_midi(name)))


def mix(length, *parts):
    """parts: (시작초, 배열, 게인)"""
    n = int(length * SR)
    out = np.zeros(n)
    for start, x, g in parts:
        s = int(start * SR)
        e = min(n, s + len(x))
        if s < n:
            out[s:e] += g * x[: e - s]
    return out


def room(x, amount=0.18, seconds=0.9):
    ir = make_ir(seconds, (0.8, 0.65, 0.45, 0.3), predelay=0.006, seed=101)
    wet = convolve_linear(np.vstack([x, x]), ir).mean(axis=0)[: len(x)]
    return x + wet * amount


def finish(x, peak_db, length=None, fout=0.03):
    if length is not None:
        n = int(length * SR)
        x = np.concatenate([x, np.zeros(max(0, n - len(x)))])[:n]
    x = x - np.mean(x)
    x = fade_edges(x, 0.0015, fout)
    p = np.max(np.abs(x))
    return x * (undb(peak_db) / max(p, 1e-9))


def noise(n, seed):
    return rng(seed).standard_normal(n)


def sweep_noise(length, f0, f1, seed, q=1.5):
    """주파수가 움직이는 대역 노이즈(종이·바람 소리) — 짧은 블록마다 필터를 바꿔 이어 붙인다."""
    n = int(length * SR)
    src = noise(n, seed)
    out = np.zeros(n)
    blk = 256
    win = np.hanning(blk * 2)
    for i in range(0, n - blk, blk):
        frac = i / n
        fc = f0 * (f1 / f0) ** frac
        seg = src[max(0, i - blk): i + blk]
        y = bandpass(seg, fc / q, min(fc * q, 15000), 2)
        w = win[: len(y)]
        s = max(0, i - blk)
        out[s: s + len(y)] += y * w
    return out


def coin(seed=0, base=1850):
    n = int(0.35 * SR)
    t = _t(n)
    g = rng(seed)
    y = np.zeros(n)
    # 고음 배음은 금방 사그라들게: 반짝임은 남기고 귀를 찌르지 않게
    for r, a, tau in ((1.0, 1.0, 0.12), (1.47, 0.45, 0.05), (2.09, 0.22, 0.03), (2.71, 0.1, 0.02)):
        f = base * r * (1 + g.uniform(-0.01, 0.01))
        y += a * np.sin(2 * np.pi * f * t + g.uniform(0, 6)) * np.exp(-t / tau)
    y += 0.5 * np.sin(2 * np.pi * base * 0.48 * t) * np.exp(-t / 0.025)
    y += 0.25 * highpass(noise(n, seed + 3), 3000, 2) * np.exp(-t / 0.0015)
    y *= 1 - np.exp(-t / 0.0006)
    return lowpass(y, 9000, 2)


# --------------------------------------------------------------------- UI

def ui_click():
    n = int(0.09 * SR)
    t = _t(n)
    tick = np.sin(2 * np.pi * 1350 * t) * np.exp(-t / 0.007)
    body = np.sin(2 * np.pi * 330 * t) * np.exp(-t / 0.014)
    x = tick * 0.6 + body * 0.8
    return finish(lowpass(x, 5000), -11, fout=0.02)


def ui_hover():
    n = int(0.06 * SR)
    t = _t(n)
    x = np.sin(2 * np.pi * 1050 * t) * np.exp(-t / 0.012) + 0.3 * np.sin(2 * np.pi * 1575 * t) * np.exp(-t / 0.006)
    return finish(x, -24, fout=0.015)


def panel_open():
    sw = sweep_noise(0.16, 500, 2400, 7) * np.hanning(int(0.16 * SR)) ** 0.7
    x = mix(0.42, (0.0, sw, 0.22), (0.05, harp(hz("A4"), 0.25, 0.45, seed=1), 0.7),
            (0.11, harp(hz("E5"), 0.25, 0.45, seed=2), 0.7))
    return finish(room(x, 0.12), -14, 0.42)


def panel_close():
    sw = sweep_noise(0.14, 2000, 450, 8) * np.hanning(int(0.14 * SR)) ** 0.7
    x = mix(0.36, (0.0, sw, 0.2), (0.03, harp(hz("E5"), 0.2, 0.4, seed=3), 0.6),
            (0.09, harp(hz("A4"), 0.22, 0.4, seed=4), 0.65))
    return finish(room(x, 0.1), -15, 0.36)


# --------------------------------------------------------------------- service

def order_arrive():
    x = bar_partials(hz("G5"), 0.5, 0.7, (1, 2.0, 3.0, 4.2), (1, 0.35, 0.14, 0.05), (0.9, 0.5, 0.25, 0.12), seed=5, click=0.02)
    x = x[: int(0.95 * SR)]
    x = mix(0.95, (0.0, x, 1.0), (0.0, woodblock(0.3, pitch=700), 0.25))
    return finish(room(x, 0.15), -7, 0.95, fout=0.25)


def cook_start():
    L = 0.75
    n = int(L * SR)
    t = _t(n)
    base = highpass(noise(n, 11), 1800, 2)
    base = lowpass(base, 7500, 2)
    g = rng(12)
    crack = np.zeros(n)
    idx = g.choice(n, 60, replace=False)
    crack[idx] = g.uniform(0.4, 1.0, 60) * np.where(g.random(60) > 0.5, 1, -1)
    crack = bandpass(crack, 2500, 7000, 2) * 6
    env = (1 - np.exp(-t / 0.05)) * np.exp(-t / 0.45)
    sizzle = (base * 0.5 + crack) * env
    thunk = np.sin(2 * np.pi * 120 * t) * np.exp(-t / 0.05) + 0.4 * np.sin(2 * np.pi * 240 * t) * np.exp(-t / 0.03)
    x = sizzle * 0.45 + thunk * 0.9
    return finish(x, -10, L, fout=0.15)


def cook_perfect():
    L = 1.05
    notes = ["G5", "B5", "D6", "G6"]
    parts = [(0.0, cook_start()[: int(0.25 * SR)] * np.linspace(1, 0, int(0.25 * SR)), 0.25)]
    for i, nm in enumerate(notes):
        parts.append((0.04 + i * 0.065, celesta(hz(nm), 0.4, 0.7, seed=20 + i), 0.9))
    parts.append((0.04, marimba(hz("G4"), 0.4, 0.6, seed=24), 0.6))
    parts.append((0.3, glock(hz("D6"), 0.3, 0.35, seed=25), 0.35))
    x = mix(L, *parts)
    return finish(room(x, 0.2), -5, L, fout=0.3)


def cook_success():
    L = 0.6
    x = mix(L, (0.0, marimba(hz("D5"), 0.3, 0.7, seed=30), 1.0), (0.09, marimba(hz("G5"), 0.4, 0.75, seed=31), 1.0),
            (0.09, harp(hz("B4"), 0.3, 0.4, seed=32), 0.5))
    return finish(room(x, 0.15), -7, L, fout=0.2)


def cook_failure():
    L = 0.8
    puff = sweep_noise(0.5, 1800, 250, 40) * np.hanning(int(0.5 * SR)) ** 0.5
    x = mix(L, (0.0, puff, 0.35), (0.05, marimba(hz("F4"), 0.25, 0.6, seed=41), 0.9),
            (0.2, marimba(hz("Db4"), 0.45, 0.6, seed=42), 0.9))
    return finish(room(x, 0.12), -8, L, fout=0.25)


def order_complete():
    """접시 내려놓는 '쨍'과 동전."""
    L = 0.7
    n = int(0.3 * SR)
    t = _t(n)
    clink = (np.sin(2 * np.pi * 1430 * t) * np.exp(-t / 0.05) + 0.3 * np.sin(2 * np.pi * 3350 * t) * np.exp(-t / 0.012)
             + 0.6 * np.sin(2 * np.pi * 610 * t) * np.exp(-t / 0.04)) * (1 - np.exp(-t / 0.0008))
    x = mix(L, (0.0, clink, 0.45), (0.0, marimba(hz("A4"), 0.25, 0.5, seed=50), 0.4),
            (0.09, coin(51), 0.5), (0.15, coin(52, 2050), 0.4), (0.12, celesta(hz("E6"), 0.3, 0.4, seed=53), 0.35))
    return finish(room(x, 0.15), -6, L, fout=0.2)


def coin_sfx():
    L = 0.45
    x = mix(L, (0.0, coin(60), 0.6), (0.07, coin(61, 2050), 0.5))
    return finish(room(x, 0.12), -10, L, fout=0.15)


def purchase():
    L = 0.6
    n = int(0.12 * SR)
    t = _t(n)
    pouch = lowpass(noise(n, 70), 500, 2) * np.exp(-t / 0.03)
    x = mix(L, (0.0, coin(71), 0.5), (0.05, coin(72, 1700), 0.45), (0.1, coin(73, 1980), 0.45), (0.17, pouch, 0.9))
    return finish(room(x, 0.12), -7, L, fout=0.15)


def upgrade():
    L = 1.2
    tap = woodblock(0.9, pitch=520)
    tap2 = woodblock(0.8, pitch=560)
    parts = [(0.0, tap, 0.8), (0.12, tap2, 0.8)]
    for i, nm in enumerate(["C5", "E5", "G5", "C6"]):
        parts.append((0.26 + i * 0.07, bell(hz(nm), 0.4, 0.55, seed=80 + i)[: int(0.9 * SR)], 0.7))
    x = mix(L, *parts)
    return finish(room(x, 0.2), -5, L, fout=0.35)


def card_pick():
    L = 1.0
    sw = sweep_noise(0.13, 900, 3000, 90) * np.hanning(int(0.13 * SR))
    parts = [(0.0, sw, 0.3)]
    for i, nm in enumerate(["D5", "F#5", "A5", "D6"]):
        parts.append((0.06 + i * 0.03, celesta(hz(nm), 0.6, 0.55, seed=91 + i), 0.75))
    parts.append((0.06, harp(hz("D4"), 0.6, 0.5, seed=95), 0.6))
    x = mix(L, *parts)
    return finish(room(x, 0.25), -6, L, fout=0.3)


def guest_angry():
    """'흥!' 하고 나가는 손님: 낮게 떨어지는 두 음절 콧소리."""
    L = 0.7
    out = np.zeros(int(L * SR))
    for start, f0, f1, dur, amp in ((0.0, 210, 175, 0.16, 0.8), (0.2, 185, 120, 0.3, 1.0)):
        n = int(dur * SR)
        t = _t(n)
        f = f0 * (f1 / f0) ** (t / dur)
        ph = 2 * np.pi * np.cumsum(f) / SR
        y = sum((1 / k) * np.sin(k * ph) for k in range(1, 14))
        y = peq(y, 450, 9, 2.0)
        y = peq(y, 1100, 4, 2.5)
        y = lowpass(y, 1800, 2)
        env = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 0.6 * np.exp(-t / (dur * 0.9))
        s = int(start * SR)
        out[s:s + n] += y * env * amp
    thud = mix(L, (0.42, lowpass(noise(int(0.1 * SR), 100), 300, 2) * exp_decay(int(0.1 * SR), 0.02), 0.6))
    return finish(room(out + thud, 0.1), -8, L, fout=0.15)


def reputation_up():
    L = 0.75
    parts = [(i * 0.07, glock(hz(nm), 0.3, 0.5, seed=110 + i), 0.8) for i, nm in enumerate(["A5", "C#6", "E6"])]
    parts.append((0.0, harp(hz("A4"), 0.4, 0.4, seed=114), 0.5))
    return finish(room(mix(L, *parts), 0.22), -9, L, fout=0.3)


def reputation_down():
    L = 0.75
    parts = [(0.0, musicbox(hz("E5"), 0.3, 0.55, seed=120), 0.8), (0.14, musicbox(hz("C5"), 0.5, 0.5, seed=121), 0.8),
             (0.14, harp(hz("A3"), 0.5, 0.35, seed=122), 0.5)]
    return finish(room(mix(L, *parts), 0.2), -10, L, fout=0.3)


def order_fail():
    L = 0.42
    n = int(0.3 * SR)
    t = _t(n)
    f = 220 * (1 - 0.25 * (1 - np.exp(-t / 0.05)))
    ph = 2 * np.pi * np.cumsum(f) / SR
    bonk = (np.sin(ph) + 0.25 * np.sin(3.9 * ph)) * np.exp(-t / 0.08) * (1 - np.exp(-t / 0.001))
    x = mix(L, (0.0, bonk, 0.9), (0.0, woodblock(0.4, pitch=380), 0.3))
    return finish(room(x, 0.1), -9, L, fout=0.12)


def day_start():
    """문 여는 종: 문에 매단 작은 종 세 개 + 가게 종 내림 화음."""
    L = 1.6
    parts = []
    g = rng(130)
    for i in range(7):
        parts.append((0.0 + i * 0.035 + g.uniform(0, 0.01), bell(hz("E6") * g.uniform(0.97, 1.05), 0.2, 0.25, seed=131 + i)[: int(0.5 * SR)], 0.25))
    for i, nm in enumerate(["G5", "E5", "C5"]):
        parts.append((0.18 + i * 0.22, bell(hz(nm), 0.6, 0.6, seed=140 + i)[: int(1.1 * SR)], 0.8))
    x = mix(L, *parts)
    return finish(room(x, 0.25), -5, L, fout=0.4)


def settlement():
    """하루 정산: 짧고 따뜻한 마침 징글 (다장조)."""
    L = 1.9
    parts = []
    for i, nm in enumerate(["C4", "G4", "C5", "E5", "G5"]):
        parts.append((i * 0.045, harp(hz(nm), 1.2, 0.5, seed=150 + i), 0.6))
    for i, (nm, st) in enumerate((("E5", 0.25), ("G5", 0.45), ("C6", 0.65))):
        parts.append((st, marimba(hz(nm), 0.4, 0.6, seed=160 + i), 0.7))
        parts.append((st, celesta(hz(nm), 0.5, 0.45, seed=165 + i), 0.5))
    parts.append((0.65, glock(hz("E6"), 0.6, 0.3, seed=170), 0.3))
    parts.append((0.65, glock(hz("G6"), 0.6, 0.25, seed=171), 0.25))
    x = mix(L, *parts)
    return finish(room(x, 0.3), -4, L, fout=0.5)


SFX = [
    ("sfx.ui_click", "sfx-ui-click", ui_click, "버튼 누름: 나무를 톡 두드리는 짧은 소리"),
    ("sfx.ui_hover", "sfx-ui-hover", ui_hover, "버튼 위에 올림: 아주 작은 톡"),
    ("sfx.panel_open", "sfx-panel-open", panel_open, "창 열기: 종이 스치는 소리와 올라가는 하프 두 음"),
    ("sfx.panel_close", "sfx-panel-close", panel_close, "창 닫기: 내려가는 하프 두 음"),
    ("sfx.order_arrive", "sfx-order-arrive", order_arrive, "주문 들어옴: 카운터 종 '딩'"),
    ("sfx.cook_start", "sfx-cook-start", cook_start, "조리 시작: 팬에 올리는 '툭'과 지글거림"),
    ("sfx.cook_perfect", "sfx-cook-perfect", cook_perfect, "완벽한 요리: 반짝이는 첼레스타 아르페지오"),
    ("sfx.cook_success", "sfx-cook-success", cook_success, "요리 성공(보통): 마림바 두 음 올라감"),
    ("sfx.cook_failure", "sfx-cook-failure", cook_failure, "요리 실패: 연기 '퓨'와 내려가는 마림바"),
    ("sfx.order_complete", "sfx-order-complete", order_complete, "음식 판매: 접시 '쨍'과 동전"),
    ("sfx.coin", "sfx-coin", coin_sfx, "돈 들어옴: 동전 두 개"),
    ("sfx.purchase", "sfx-purchase", purchase, "재료 구매: 동전 세 개와 주머니"),
    ("sfx.upgrade", "sfx-upgrade", upgrade, "시설 확장: 망치 두 번과 올라가는 종"),
    ("sfx.card_pick", "sfx-card-pick", card_pick, "업그레이드 카드 고름: 카드 스침과 반짝이는 화음"),
    ("sfx.guest_angry", "sfx-guest-angry", guest_angry, "화난 손님 퇴장: '흥!' 콧소리"),
    ("sfx.reputation_up", "sfx-reputation-up", reputation_up, "평판 오름: 올라가는 글로켄슈필 세 음"),
    ("sfx.reputation_down", "sfx-reputation-down", reputation_down, "평판 내림: 내려가는 오르골 두 음"),
    ("sfx.order_fail", "sfx-order-fail", order_fail, "잘못된 서빙·품절: 나무 '퉁'"),
    ("sfx.day_start", "sfx-day-start", day_start, "영업 시작: 문 종소리와 내려가는 가게 종"),
    ("sfx.settlement", "sfx-settlement", settlement, "하루 정산: 따뜻한 마침 징글"),
]
