"""악기 합성. 모든 악기는 (주파수, 길이 초, 세기 0..1, 시드) → 모노 numpy 배열을 돌려준다.

- pluck: Karplus-Strong 현 (류트·하프·피치카토·콘트라베이스)
- flute / ocarina / whistle: 가산 합성 + 숨소리 노이즈 + 늦게 들어오는 비브라토
- accordion: 두 리드를 살짝 어긋나게 맞춘 가산 합성(뮤제트 울림)
- pad: 여러 겹 디튠 톱니파 현악 패드
- epiano / celesta / musicbox / bell: FM과 비조화 배음 가산 합성
- 타악기: 프레임드럼(보드란), 카혼 킥, 셰이커, 탬버린, 우드블록, 브러시 스네어
"""
import numpy as np
from dsp import SR, rng, lowpass, highpass, bandpass, adsr, exp_decay, fade_edges, peq


def _t(n):
    return np.arange(n) / SR


# ---------------------------------------------------------------- plucked strings

def ks(freq, dur, vel=0.8, decay=2.0, bright=0.5, pos=0.18, stretch=0.5, seed=0, damp=0.06):
    """Karplus-Strong. 블록 단위로 벡터화하고, 정수 주기 오차는 재표본화로 바로잡는다."""
    g = rng(seed)
    p_float = SR / freq
    p = max(2, int(round(p_float)))
    f_r = SR / p
    ratio = freq / f_r
    n_out = int(dur * SR)
    n = int(n_out * ratio) + p + 4
    exc = g.uniform(-1, 1, p)
    # 세기가 약할수록 어두운 들뜸 (손가락 살 vs 손톱)
    smooth = 0.15 + 0.8 * (1 - bright) * (1.15 - 0.5 * vel)
    smooth = min(max(smooth, 0.0), 0.95)
    for _ in range(2):
        exc = np.convolve(exc, [1 - smooth, smooth], mode="same")
        exc[0] = exc[0] * (1 - smooth) + exc[-1] * smooth
    # 뜯는 위치 빗살 필터
    k = max(1, int(p * pos))
    exc = exc - np.roll(exc, k) * 0.9
    exc -= exc.mean()
    exc /= max(np.max(np.abs(exc)), 1e-9)
    rho = np.exp(-6.91 * p / (decay * SR))
    y = np.zeros(n + 1)
    y[1:p + 1] = exc
    i = p + 1
    while i < n + 1:
        end = min(i + p, n + 1)
        y[i:end] = rho * ((1 - stretch) * y[i - p:end - p] + stretch * y[i - p - 1:end - p - 1])
        i = end
    y = y[1:]
    if abs(ratio - 1) > 1e-6:
        src = np.arange(n_out) * ratio
        y = np.interp(src, np.arange(len(y)), y)
    else:
        y = y[:n_out]
    # 음 끝에서 손으로 줄을 막는다
    env = np.ones(n_out)
    nd = int(damp * SR)
    if nd > 0 and n_out > nd:
        env[-nd:] = np.linspace(1, 0, nd) ** 2
    return fade_edges(y * env * vel, 0.0005, 0.002)


def lute(freq, dur, vel=0.8, seed=0):
    x = ks(freq, dur + 0.15, vel, decay=1.6, bright=0.62 + 0.3 * vel, pos=0.2, stretch=0.42, seed=seed)
    x = peq(x, 220, 2.0, 1.2)       # 몸통 울림
    x = lowpass(x, 8500, 2)
    return x


def harp(freq, dur, vel=0.7, seed=0):
    x = ks(freq, dur + 0.6, vel, decay=2.6 if freq < 500 else 2.0, bright=0.58, pos=0.45, stretch=0.45, seed=seed, damp=0.25)
    s = np.sin(2 * np.pi * freq * _t(len(x))) * exp_decay(len(x), 0.7) * 0.12 * vel
    x = x + fade_edges(s, 0.004, 0.2)
    if freq < 160:
        x = highpass(x, 70, 2)
    return lowpass(x, 8000, 2)


def pizz(freq, dur, vel=0.8, seed=0):
    x = ks(freq, max(dur, 0.35), vel, decay=0.55, bright=0.48, pos=0.3, stretch=0.47, seed=seed, damp=0.05)
    x = peq(x, 400, 2, 1.0)
    return lowpass(x, 6500, 2)


def upright_bass(freq, dur, vel=0.8, seed=0):
    n = int((dur + 0.08) * SR)
    x = ks(freq, dur + 0.08, vel, decay=1.4, bright=0.2, pos=0.25, stretch=0.5, seed=seed, damp=0.07)
    t = _t(n)
    s = np.sin(2 * np.pi * freq * t) * (1 - np.exp(-t / 0.004)) * exp_decay(n, 0.9)
    env = np.ones(n)
    nd = int(0.07 * SR)
    env[-nd:] = np.linspace(1, 0, nd) ** 2
    y = 0.75 * x + 0.32 * vel * s * env
    return lowpass(y, 2600, 2)


# ---------------------------------------------------------------- winds

def _vibrato_phase(freq, n, rate=5.2, depth=0.006, delay=0.25, seed=0, drift=0.0015):
    t = _t(n)
    g = rng(seed)
    ramp = np.clip((t - delay) / 0.35, 0, 1)
    vib = depth * ramp * np.sin(2 * np.pi * rate * t + g.uniform(0, 6.28))
    wander = drift * np.sin(2 * np.pi * 0.7 * t + g.uniform(0, 6.28))
    inst = freq * (1 + vib + wander)
    return 2 * np.pi * np.cumsum(inst) / SR


def flute(freq, dur, vel=0.7, seed=0, breath=0.06, attack=0.07, release=0.14, partials=(1, 0.3, 0.12, 0.05, 0.02)):
    n = int((dur + release) * SR)
    ph = _vibrato_phase(freq, n, seed=seed)
    tone = sum(a * np.sin((k + 1) * ph) for k, a in enumerate(partials))
    g = rng(seed + 11)
    noise = bandpass(g.standard_normal(n), freq * 0.9, min(freq * 5, 12000), 2)
    env = adsr(n, a=attack, d=0.12, s=0.85, r=release, gate=dur)
    # 살짝 부풀었다가 가라앉는 숨
    t = _t(n)
    swell = 1 + 0.06 * np.sin(np.pi * np.clip(t / max(dur, 0.1), 0, 1))
    chiff = np.exp(-t / 0.03)
    y = (tone * swell + noise * (breath + 0.25 * chiff) * 0.6) * env * vel
    return fade_edges(lowpass(y, 10000, 2), 0.002, 0.01)


def ocarina(freq, dur, vel=0.7, seed=0):
    return flute(freq, dur, vel, seed, breath=0.035, attack=0.05, release=0.12, partials=(1, 0.12, 0.05, 0.015))


def whistle(freq, dur, vel=0.7, seed=0):
    return flute(freq, dur, vel, seed, breath=0.04, attack=0.025, release=0.08, partials=(1, 0.16, 0.06, 0.02))


def accordion(freq, dur, vel=0.6, seed=0, release=0.07):
    n = int((dur + release) * SR)
    t = _t(n)
    g = rng(seed)
    y = np.zeros(n)
    nmax = int(min(30, 3800 / freq))
    for detune, amp in ((1.0, 0.6), (1.0035, 0.45), (0.9968, 0.3)):
        ph0 = g.uniform(0, 6.28)
        f = freq * detune
        for k in range(1, nmax + 1):
            a = amp / (k ** 1.15)
            if k * f > 2600:
                a *= np.exp(-(k * f - 2600) / 1200)  # 2.6 kHz 위는 일찍 접는다(귀 피로 방지)
            y += a * np.sin(2 * np.pi * k * f * t + ph0 * k)
    env = adsr(n, a=0.035, d=0.08, s=0.88, r=release, gate=dur)
    bellows = 1 + 0.04 * np.sin(2 * np.pi * 0.9 * t + g.uniform(0, 6))
    y = y * env * bellows * vel
    y = peq(y, 1100, 2.0, 1.2)
    y = lowpass(y, 6000, 2)
    return fade_edges(y * 0.35, 0.002, 0.01)


def pad(freq, dur, vel=0.5, seed=0, attack=0.6, release=1.0, cutoff=3400):
    n = int((dur + release) * SR)
    t = _t(n)
    g = rng(seed)
    y = np.zeros(n)
    nmax = int(min(28, cutoff * 1.6 / freq))
    for d in (-0.0045, 0.0, 0.0052):
        f = freq * (1 + d)
        ph0 = g.uniform(0, 6.28, nmax + 1)
        lfo = 1 + 0.0012 * np.sin(2 * np.pi * (0.3 + g.uniform(0, 0.2)) * t)
        ph = 2 * np.pi * np.cumsum(f * lfo) / SR
        for k in range(1, nmax + 1):
            y += (1.0 / k) * np.sin(k * ph + ph0[k])
    env = adsr(n, a=attack, d=0.3, s=0.9, r=release, gate=dur)
    y = lowpass(y * env, cutoff, 2)
    return fade_edges(y * vel * 0.12, 0.004, 0.05)


def choir(freq, dur, vel=0.5, seed=0):
    """'우' 모음 같은 부드러운 패드: 포먼트 필터를 거친 패드."""
    x = pad(freq, dur, vel, seed, attack=0.8, release=1.2, cutoff=3000)
    x = peq(x, 350, 6, 2.0)
    x = peq(x, 800, 3, 2.5)
    return lowpass(x, 1600, 2) * 1.4


# ---------------------------------------------------------------- mallets & keys

def epiano(freq, dur, vel=0.6, seed=0, release=0.25):
    n = int((dur + release + 0.4) * SR)
    t = _t(n)
    idx = (1.2 + 2.0 * vel) * np.exp(-t / 0.35)
    mod = np.sin(2 * np.pi * freq * t)
    car = np.sin(2 * np.pi * freq * t + idx * mod)
    tine = np.sin(2 * np.pi * freq * 7.0 * t) * np.exp(-t / 0.05) * 0.12 * vel
    env = np.exp(-t / (1.6 if freq < 600 else 0.9))
    gate = adsr(n, a=0.002, d=0.01, s=1.0, r=release, gate=dur)
    y = (car * env + tine) * gate * vel
    return fade_edges(lowpass(y, 5000, 2) * 0.6, 0.0005, 0.02)


def bar_partials(freq, dur, vel, ratios, amps, taus, seed=0, click=0.0, cutoff=9000):
    n = int((dur + max(taus) * 3) * SR)
    t = _t(n)
    y = np.zeros(n)
    for r, a, tau in zip(ratios, amps, taus):
        if freq * r < SR / 2.2:
            y += a * np.sin(2 * np.pi * freq * r * t) * np.exp(-t / tau)
    if click:
        g = rng(seed)
        y += click * highpass(g.standard_normal(n), 2000, 2) * np.exp(-t / 0.003)
    y *= 1 - np.exp(-t / 0.0015)
    return fade_edges(lowpass(y * vel, cutoff, 2), 0.0, 0.01)


def celesta(freq, dur, vel=0.6, seed=0):
    return bar_partials(freq, dur, vel, (1, 2.0, 3.98, 8.2), (1, 0.25, 0.12, 0.03), (0.9, 0.35, 0.15, 0.04), seed, 0.04, 7000) * 0.5


def musicbox(freq, dur, vel=0.6, seed=0):
    return bar_partials(freq, dur, vel, (1, 2.0, 5.4, 9.1), (1, 0.18, 0.1, 0.03), (1.1, 0.45, 0.12, 0.03), seed, 0.06, 6500) * 0.5


def glock(freq, dur, vel=0.6, seed=0):
    return bar_partials(freq, dur, vel, (1, 2.76, 5.4, 8.93), (1, 0.3, 0.12, 0.05), (1.2, 0.3, 0.1, 0.05), seed, 0.05, 9000) * 0.45


def bell(freq, dur, vel=0.6, seed=0):
    """작은 손종(가게 종)."""
    return bar_partials(freq, dur, vel, (1, 2.0, 2.4, 3.0, 4.2, 5.4), (1, 0.6, 0.45, 0.3, 0.2, 0.12),
                        (1.6, 0.9, 0.7, 0.5, 0.3, 0.2), seed, 0.03, 8000) * 0.35


def marimba(freq, dur, vel=0.6, seed=0):
    return bar_partials(freq, dur, vel, (1, 3.93, 9.2), (1, 0.15, 0.04), (0.5, 0.08, 0.02), seed, 0.02, 5000) * 0.6


# ---------------------------------------------------------------- percussion

def frame_drum(vel=0.8, seed=0, pitch=108, tone=0.2):
    n = int(0.6 * SR)
    t = _t(n)
    f = pitch * (1 + 0.6 * np.exp(-t / 0.025))
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t / tone * 1.0)
    g = rng(seed)
    skin = (lowpass(g.standard_normal(n), 900, 2) * 0.5 + bandpass(g.standard_normal(n), 1200, 4000, 2) * 0.35) * np.exp(-t / 0.03)
    y = (body + skin) * vel
    return fade_edges(y, 0.0003, 0.02) * 0.9


def kick(vel=0.8, seed=0):
    n = int(0.4 * SR)
    t = _t(n)
    f = 52 * (1 + 2.2 * np.exp(-t / 0.018))
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t / 0.16)
    g = rng(seed)
    y += lowpass(g.standard_normal(n), 2500, 2) * np.exp(-t / 0.006) * 0.25
    return fade_edges(y * vel, 0.0003, 0.02)


def shaker(vel=0.5, seed=0, length=0.09):
    n = int((length + 0.05) * SR)
    t = _t(n)
    g = rng(seed)
    x = bandpass(g.standard_normal(n), 4500, 10000, 2)
    env = (1 - np.exp(-t / 0.012)) * np.exp(-t / (length * 0.45))
    return fade_edges(x * env * vel * 0.35, 0.001, 0.01)


def tambourine(vel=0.5, seed=0):
    n = int(0.3 * SR)
    t = _t(n)
    g = rng(seed)
    jingle = np.zeros(n)
    for f in (6100, 7450, 8900, 10300):
        jingle += np.sin(2 * np.pi * (f + g.uniform(-80, 80)) * t) * np.exp(-t / 0.07)
    noise = bandpass(g.standard_normal(n), 6000, 12000, 2) * np.exp(-t / 0.05)
    y = (jingle * 0.12 + noise * 0.6) * vel
    return fade_edges(y * 0.4, 0.0005, 0.01)


def woodblock(vel=0.6, seed=0, pitch=900):
    n = int(0.12 * SR)
    t = _t(n)
    y = np.sin(2 * np.pi * pitch * t) * np.exp(-t / 0.018) + 0.4 * np.sin(2 * np.pi * pitch * 2.3 * t) * np.exp(-t / 0.008)
    return fade_edges(y * vel * 0.5, 0.0002, 0.01)


def brush(vel=0.5, seed=0, length=0.12):
    n = int((length + 0.05) * SR)
    t = _t(n)
    g = rng(seed)
    x = bandpass(g.standard_normal(n), 1200, 6000, 2)
    env = (1 - np.exp(-t / 0.004)) * np.exp(-t / (length * 0.4))
    body = np.sin(2 * np.pi * 190 * t) * np.exp(-t / 0.04) * 0.4
    return fade_edges((x * 0.5 + body) * env * vel * 0.6, 0.0005, 0.01)


def cajon_slap(vel=0.6, seed=0):
    n = int(0.2 * SR)
    t = _t(n)
    g = rng(seed)
    x = bandpass(g.standard_normal(n), 700, 4000, 2) * np.exp(-t / 0.03)
    body = np.sin(2 * np.pi * 240 * t) * np.exp(-t / 0.05)
    return fade_edges((x * 0.6 + body * 0.5) * vel * 0.7, 0.0003, 0.01)


INSTRUMENTS = {
    "lute": lute, "harp": harp, "pizz": pizz, "bass": upright_bass,
    "flute": flute, "ocarina": ocarina, "whistle": whistle, "accordion": accordion,
    "pad": pad, "choir": choir, "epiano": epiano, "celesta": celesta, "musicbox": musicbox,
    "glock": glock, "bell": bell, "marimba": marimba,
}

DRUMS = {
    "frame": frame_drum, "frame_hi": lambda vel=0.8, seed=0: frame_drum(vel, seed, pitch=150, tone=0.12),
    "kick": kick, "shaker": shaker, "tamb": tambourine, "wood": woodblock, "brush": brush, "slap": cajon_slap,
}
