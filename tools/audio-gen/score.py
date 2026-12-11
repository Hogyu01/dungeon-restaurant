"""악보 표기와 편곡 엔진.

멜로디는 'E5:1 D5:.5 C5:.5 R:1' 같은 글자로 적는다(음이름+옥타브:박자, R=쉼표,
끝에 !는 강세, ?는 여리게). 코드는 'Am7', 'F/A', 'Gsus4' 처럼 적는다.
Song은 박 단위로 음을 놓고, 버스마다 팬·잔향 양을 정해 스테레오로 섞는다.
반복곡(loop=True)은 곡 길이를 넘친 꼬리를 곡 앞쪽으로 감아서 이음매가 없다.
"""
import numpy as np
from dsp import SR, rng, place, pan_gains, make_ir, convolve_circular, convolve_linear, midi_to_hz, fade_edges, integrated_lufs, undb
from instruments import INSTRUMENTS, DRUMS

NOTE_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def name_to_midi(name):
    letter = name[0].upper()
    i = 1
    acc = 0
    while i < len(name) and name[i] in "#b":
        acc += 1 if name[i] == "#" else -1
        i += 1
    octave = int(name[i:])
    return 12 * (octave + 1) + NOTE_PC[letter] + acc


def seq(text):
    """멜로디 글자 → [(midi|None, 박, 세기배율)]"""
    out = []
    last = 1.0
    for tok in text.replace("|", " ").split():
        mult = 1.0
        if tok.endswith("!"):
            mult, tok = 1.18, tok[:-1]
        elif tok.endswith("?"):
            mult, tok = 0.72, tok[:-1]
        if ":" in tok:
            nm, b = tok.split(":")
            last = float(b)
        else:
            nm = tok
        out.append((None if nm.upper() == "R" else name_to_midi(nm), last, mult))
    return out


QUALITIES = {
    "": (0, 4, 7), "m": (0, 3, 7), "7": (0, 4, 7, 10), "maj7": (0, 4, 7, 11), "m7": (0, 3, 7, 10),
    "sus2": (0, 2, 7), "sus4": (0, 5, 7), "add9": (0, 4, 7, 14), "madd9": (0, 3, 7, 14), "dim": (0, 3, 6),
    "6": (0, 4, 7, 9), "m6": (0, 3, 7, 9), "9": (0, 4, 7, 10, 14), "m9": (0, 3, 7, 10, 14), "7sus4": (0, 5, 7, 10),
    "aug": (0, 4, 8), "dim7": (0, 3, 6, 9), "m7b5": (0, 3, 6, 10), "maj9": (0, 4, 7, 11, 14),
}


def parse_chord(sym):
    """→ (root_pc, intervals, bass_pc)"""
    bass = None
    if "/" in sym:
        sym, b = sym.split("/")
        bass = NOTE_PC[b[0]] + (1 if b[1:2] == "#" else -1 if b[1:2] == "b" else 0)
    root = NOTE_PC[sym[0]]
    q = sym[1:]
    if q[:1] in ("#", "b"):
        root += 1 if q[0] == "#" else -1
        q = q[1:]
    root %= 12
    ivs = QUALITIES[q]
    return root, ivs, (root if bass is None else bass % 12)


def chord_pcs(sym):
    root, ivs, _ = parse_chord(sym)
    return [(root + i) % 12 for i in ivs]


def bass_note(sym, lo=36):
    _, _, b = parse_chord(sym)
    m = lo + ((b - lo) % 12)
    return m


def chord_tone(sym, degree, lo=48):
    """degree 0=근음, 1=3음, 2=5음, 3=7음(없으면 옥타브) — lo 위 가장 가까운 자리."""
    root, ivs, _ = parse_chord(sym)
    octs, d = divmod(degree, len(ivs))
    pc = (root + ivs[d]) % 12
    base = lo + ((pc - lo) % 12)
    return base + 12 * octs


def voice(sym, prev=None, lo=52, hi=74, n=None):
    """음역 안에서 이전 보이싱과 가장 가깝게 움직이는 자리바꿈을 고른다."""
    pcs = chord_pcs(sym)
    if n is not None and len(pcs) > n:
        # 5음 생략(색채음은 남긴다)
        root, ivs, _ = parse_chord(sym)
        if 7 in ivs and len(pcs) > n:
            pcs.remove((root + 7) % 12)
        pcs = pcs[:n]
    cands = []
    for rot in range(len(pcs)):
        order = pcs[rot:] + pcs[:rot]
        for start in range(lo, lo + 12):
            if start % 12 != order[0]:
                continue
            v = [start]
            for pc in order[1:]:
                m = v[-1] + 1
                while m % 12 != pc:
                    m += 1
                v.append(m)
            if v[-1] <= hi:
                cands.append(v)
    if not cands:
        return sorted(lo + ((pc - lo) % 12) for pc in pcs)
    if prev is None:
        center = (lo + hi) / 2
        return min(cands, key=lambda v: abs(np.mean(v) - center))
    ps = sorted(prev)

    def cost(v):
        vs = sorted(v)
        k = min(len(vs), len(ps))
        return sum(abs(a - b) for a, b in zip(vs[:k], ps[:k])) + abs(np.mean(vs) - np.mean(ps))
    return min(cands, key=cost)


class Bus:
    def __init__(self, n, pan=0.0, reverb=0.25, gain=1.0, width=0.0, level=None):
        self.buf = np.zeros(n)
        self.wide = np.zeros((2, n)) if width else None
        self.pan, self.reverb, self.gain, self.width = pan, reverb, gain, width
        # level: 이 버스가 연주하는 동안의 목표 라우드니스(LUFS). 믹스 균형을 수치로 맞춘다.
        self.level = level


class Song:
    def __init__(self, bpm, beats_per_bar, bars, loop=True, tail=4.0, swing=0.0, seed=1, humanize=0.006,
                 ir=None, reverb_gain=1.0):
        self.bpm = bpm
        self.bpb = beats_per_bar
        self.bars = bars
        self.spb = 60.0 / bpm
        self.loop = loop
        self.length = int(round(bars * beats_per_bar * self.spb * SR))
        self.n = self.length if loop else self.length + int(tail * SR)
        self.swing = swing
        self.rng = rng(seed)
        self.humanize = humanize
        self.buses = {}
        self.ir = ir if ir is not None else make_ir()
        self.reverb_gain = reverb_gain
        self._cache = {}
        self._seed = seed * 1000

    def bus(self, name, pan=0.0, reverb=0.25, gain=1.0, width=0.0, level=None):
        self.buses[name] = Bus(self.n, pan, reverb, gain, width, level)
        return self.buses[name]

    def beat_to_sample(self, beat, jitter=True):
        frac = beat % 1.0
        if self.swing and abs(frac - 0.5) < 1e-6:
            beat += self.swing * 0.5
        s = beat * self.spb
        if jitter and self.humanize:
            s += self.rng.normal(0, self.humanize * 0.5)
        return int(round(s * SR))

    def _render(self, inst, midi, seconds, vel, variant, kw):
        key = (inst, int(midi), round(seconds, 3), round(vel, 2), variant, tuple(sorted(kw.items())))
        if key not in self._cache:
            fn = INSTRUMENTS[inst]
            self._cache[key] = fn(float(midi_to_hz(midi)), seconds, vel, seed=self._seed + int(midi) * 7 + variant, **kw)
        return self._cache[key]

    def note(self, bus, inst, midi, beat, beats, vel=0.7, jitter=True, **kw):
        if midi is None:
            return
        seconds = max(0.03, beats * self.spb)
        vel = float(np.clip(vel * (1 + self.rng.normal(0, 0.04)), 0.05, 1.0))
        variant = int(self.rng.integers(0, 3))
        x = self._render(inst, midi, seconds, vel, variant, kw)
        self.events = getattr(self, "events", [])
        self.events.append((bus, inst, int(midi), beat, beats))
        b = self.buses[bus]
        start = self.beat_to_sample(beat, jitter)
        if b.wide is not None:
            # 음마다 좌우 위치를 살짝 흩어 넓게
            p = np.clip(b.pan + self.rng.uniform(-b.width, b.width), -1, 1)
            gl, gr = pan_gains(p)
            place(b.wide, start, np.vstack([x * gl, x * gr]), 1.0, self.loop)
        else:
            place(b.buf, start, x, 1.0, self.loop)

    def chord(self, bus, inst, midis, beat, beats, vel=0.6, strum=0.0, **kw):
        for i, m in enumerate(midis):
            self.note(bus, inst, m, beat + i * strum / self.spb, beats - i * strum / self.spb, vel * (1 - 0.04 * i), **kw)

    def drum(self, bus, kind, beat, vel=0.7, jitter=True):
        variant = int(self.rng.integers(0, 4))
        key = ("drum", kind, round(vel, 2), variant)
        if key not in self._cache:
            self._cache[key] = DRUMS[kind](vel, seed=self._seed + variant * 31 + hash(kind) % 97)
        place(self.buses[bus].buf, self.beat_to_sample(beat, jitter), self._cache[key], 1.0, self.loop)

    def melody(self, bus, inst, text, start_beat, vel=0.7, legato=0.95, transpose=0, **kw):
        beat = start_beat
        for midi, beats, mult in seq(text):
            if midi is not None:
                self.note(bus, inst, midi + transpose, beat, beats * legato, vel * mult, **kw)
            beat += beats
        return beat

    def render(self):
        dry = np.zeros((2, self.n))
        send = np.zeros((2, self.n))
        for b in self.buses.values():
            if b.wide is not None:
                st = b.wide.copy()
                gl, gr = pan_gains(b.pan)
                st += np.vstack([b.buf * gl, b.buf * gr])
            else:
                gl, gr = pan_gains(b.pan)
                st = np.vstack([b.buf * gl, b.buf * gr])
            if b.level is not None and np.any(st):
                st *= undb(b.level - integrated_lufs(st))
            st *= b.gain
            self.bus_lufs = getattr(self, "bus_lufs", {})
            dry += st
            send += st * b.reverb
        if self.loop:
            wet = convolve_circular(send, self.ir)
        else:
            wet = convolve_linear(send, self.ir)[:, : self.n]
        out = dry + wet * 0.55 * self.reverb_gain
        if not self.loop:
            out[0] = fade_edges(out[0], 0.0005, 0.6)
            out[1] = fade_edges(out[1], 0.0005, 0.6)
        return out
