"""던전 식당 소리 합성용 DSP 기초 도구.

필터, 엔벨로프, 잔향(합성 임펄스 응답 컨볼루션), 마스터링(컴프레서·리미터),
BS.1770 라우드니스 측정을 numpy/scipy로 구현한다. 외부 샘플은 쓰지 않는다.
모든 난수는 시드를 고정한 numpy Generator에서 나오므로 다시 돌려도 같은 결과가 나온다.
"""
import numpy as np
from scipy import signal
from scipy.ndimage import minimum_filter1d, uniform_filter1d

SR = 44100


def rng(seed):
    return np.random.default_rng(seed)


def midi_to_hz(m):
    return 440.0 * 2.0 ** ((np.asarray(m, dtype=float) - 69.0) / 12.0)


def db(x):
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


def undb(d):
    return 10.0 ** (d / 20.0)


# ---------------------------------------------------------------- filters

def _sos(kind, freq, order=2, sr=SR):
    nyq = sr / 2.0
    if isinstance(freq, (tuple, list)):
        wn = [min(max(f / nyq, 1e-4), 0.999) for f in freq]
    else:
        wn = min(max(freq / nyq, 1e-4), 0.999)
    return signal.butter(order, wn, btype=kind, output="sos")


def lowpass(x, freq, order=2):
    return signal.sosfilt(_sos("lowpass", freq, order), x, axis=-1)


def highpass(x, freq, order=2):
    return signal.sosfilt(_sos("highpass", freq, order), x, axis=-1)


def bandpass(x, lo, hi, order=2):
    return signal.sosfilt(_sos("bandpass", (lo, hi), order), x, axis=-1)


def biquad_peak(freq, gain_db, q, sr=SR):
    a = 10 ** (gain_db / 40.0)
    w0 = 2 * np.pi * freq / sr
    alpha = np.sin(w0) / (2 * q)
    b = np.array([1 + alpha * a, -2 * np.cos(w0), 1 - alpha * a])
    aa = np.array([1 + alpha / a, -2 * np.cos(w0), 1 - alpha / a])
    return b / aa[0], aa / aa[0]


def biquad_shelf(freq, gain_db, high=True, q=0.7071, sr=SR):
    a = 10 ** (gain_db / 40.0)
    w0 = 2 * np.pi * freq / sr
    alpha = np.sin(w0) / (2 * q)
    cw = np.cos(w0)
    sa = 2 * np.sqrt(a) * alpha
    if high:
        b = [a * ((a + 1) + (a - 1) * cw + sa), -2 * a * ((a - 1) + (a + 1) * cw), a * ((a + 1) + (a - 1) * cw - sa)]
        aa = [(a + 1) - (a - 1) * cw + sa, 2 * ((a - 1) - (a + 1) * cw), (a + 1) - (a - 1) * cw - sa]
    else:
        b = [a * ((a + 1) - (a - 1) * cw + sa), 2 * a * ((a - 1) - (a + 1) * cw), a * ((a + 1) - (a - 1) * cw - sa)]
        aa = [(a + 1) + (a - 1) * cw + sa, -2 * ((a - 1) + (a + 1) * cw), (a + 1) + (a - 1) * cw - sa]
    b = np.array(b)
    aa = np.array(aa)
    return b / aa[0], aa / aa[0]


def peq(x, freq, gain_db, q=1.0):
    b, a = biquad_peak(freq, gain_db, q)
    return signal.lfilter(b, a, x, axis=-1)


def shelf(x, freq, gain_db, high=True):
    b, a = biquad_shelf(freq, gain_db, high)
    return signal.lfilter(b, a, x, axis=-1)


def one_pole_lp(x, coeff):
    """y[n] = (1-c) x[n] + c y[n-1]."""
    return signal.lfilter([1 - coeff], [1, -coeff], x, axis=-1)


# ---------------------------------------------------------------- envelopes

def adsr(n, a=0.01, d=0.1, s=0.7, r=0.1, sr=SR, gate=None):
    """n 샘플짜리 ADSR. gate(초)가 지나면 release로 떨어진다."""
    t = np.arange(n) / sr
    gate = (n / sr - r) if gate is None else gate
    env = np.empty(n)
    a = max(a, 1e-4)
    d = max(d, 1e-4)
    att = t < a
    env[att] = t[att] / a
    dec = (t >= a) & (t < a + d)
    env[dec] = 1 - (1 - s) * (t[dec] - a) / d
    sus = t >= a + d
    env[sus] = s
    # gate 시점의 값에서 release
    gv = np.interp(gate, t, env) if gate < t[-1] else env[-1]
    rel = t >= gate
    env[rel] = gv * np.clip(1 - (t[rel] - gate) / max(r, 1e-4), 0, 1)
    return env


def exp_decay(n, tau, sr=SR):
    return np.exp(-np.arange(n) / (tau * sr))


def fade_edges(x, fin=0.002, fout=0.005, sr=SR):
    x = x.copy()
    ni = max(1, int(fin * sr))
    no = max(1, int(fout * sr))
    ni = min(ni, len(x) // 2)
    no = min(no, len(x) // 2)
    if ni > 0:
        x[:ni] *= np.sin(np.linspace(0, np.pi / 2, ni)) ** 2
    if no > 0:
        x[-no:] *= np.cos(np.linspace(0, np.pi / 2, no)) ** 2
    return x


# ---------------------------------------------------------------- mixing helpers

def pan_gains(pan):
    """pan -1(왼쪽) ~ +1(오른쪽), 등전력."""
    ang = (pan + 1) * np.pi / 4
    return np.cos(ang), np.sin(ang)


def place(buf, start, x, gain=1.0, wrap=True):
    """buf(…, n)에 x를 start 위치부터 더한다. wrap이면 끝을 넘친 부분은 앞으로 돈다(반복곡용)."""
    n = buf.shape[-1]
    start = int(start)
    m = x.shape[-1]
    if wrap:
        start %= n
        pos = 0
        while pos < m:
            s = (start + pos) % n
            take = min(m - pos, n - s)
            buf[..., s:s + take] += gain * x[..., pos:pos + take]
            pos += take
    else:
        if start >= n:
            return
        end = min(n, start + m)
        if start < 0:
            x = x[..., -start:]
            end = min(n, m + start)
            start = 0
        buf[..., start:end] += gain * x[..., :end - start]


# ---------------------------------------------------------------- reverb

def make_ir(seconds=2.2, rt=(2.0, 1.7, 1.25, 0.8), predelay=0.018, early=True, seed=7, sr=SR):
    """스테레오 합성 임펄스 응답. 대역마다 잔향 시간이 달라 고음이 먼저 사그라든다."""
    g = rng(seed)
    n = int(seconds * sr)
    t = np.arange(n) / sr
    bands = [(None, 300), (300, 1500), (1500, 5000), (5000, None)]
    ir = np.zeros((2, n))
    for ch in range(2):
        noise = g.standard_normal(n)
        acc = np.zeros(n)
        for (lo, hi), rtb in zip(bands, rt):
            if lo is None:
                b = lowpass(noise, hi, 4)
            elif hi is None:
                b = highpass(noise, lo, 4)
            else:
                b = bandpass(noise, lo, hi, 3)
            acc += b * np.exp(-6.91 * t / rtb)
        # 부드럽게 차오르는 확산
        acc *= 1 - np.exp(-t / 0.012)
        ir[ch] = acc
    pd = int(predelay * sr)
    ir = np.concatenate([np.zeros((2, pd)), ir[:, : n - pd]], axis=1)
    if early:
        taps = [(0.007, 0.5, 0.35), (0.011, 0.32, 0.5), (0.017, 0.42, 0.28), (0.023, 0.25, 0.38),
                (0.031, 0.3, 0.22), (0.041, 0.18, 0.26), (0.053, 0.2, 0.14), (0.067, 0.12, 0.16)]
        for d, gl, gr in taps:
            i = int(d * sr)
            ir[0, i] += gl * 3.0
            ir[1, i] += gr * 3.0
    ir /= np.sqrt(np.sum(ir ** 2) / 2)
    return ir


def convolve_circular(x, ir):
    """반복곡용 원형 컨볼루션: 꼬리가 곡 앞쪽으로 자연스럽게 감긴다. x: (2, n)"""
    n = x.shape[-1]
    assert ir.shape[-1] < n
    nfft = n
    out = np.empty_like(x)
    for ch in range(x.shape[0]):
        X = np.fft.rfft(x[ch], nfft)
        H = np.fft.rfft(ir[ch % ir.shape[0]], nfft)
        out[ch] = np.fft.irfft(X * H, nfft)[:n]
    return out


def convolve_linear(x, ir):
    out = []
    for ch in range(x.shape[0]):
        out.append(signal.fftconvolve(x[ch], ir[ch % ir.shape[0]]))
    return np.array(out)


# ---------------------------------------------------------------- mastering

def k_weight(x, sr=SR):
    # pyloudnorm과 같은 방식으로 표본율에 맞춘 BS.1770 K-가중 필터
    b1, a1 = biquad_shelf(1681.974450955533, 3.999843853973347, True, 0.7071752369554196, sr)
    y = signal.lfilter(b1, a1, x, axis=-1)
    w0 = 2 * np.pi * 38.13547087602444 / sr
    q = 0.5003270373238773
    alpha = np.sin(w0) / (2 * q)
    b = np.array([(1 + np.cos(w0)) / 2, -(1 + np.cos(w0)), (1 + np.cos(w0)) / 2])
    a = np.array([1 + alpha, -2 * np.cos(w0), 1 - alpha])
    return signal.lfilter(b / a[0], a / a[0], y, axis=-1)


def integrated_lufs(x, sr=SR):
    x = np.atleast_2d(x)
    y = k_weight(x, sr)
    block = int(0.4 * sr)
    hop = int(0.1 * sr)
    if y.shape[-1] < block:
        z = np.mean(y ** 2, axis=-1)
        return -0.691 + 10 * np.log10(np.sum(z) + 1e-12)
    starts = np.arange(0, y.shape[-1] - block + 1, hop)
    cs = np.cumsum(np.concatenate([np.zeros((y.shape[0], 1)), y ** 2], axis=1), axis=1)
    z = (cs[:, starts + block] - cs[:, starts]) / block
    lk = -0.691 + 10 * np.log10(np.sum(z, axis=0) + 1e-12)
    keep = lk > -70
    if not np.any(keep):
        return -70.0
    zr = np.mean(z[:, keep], axis=1)
    rel = -0.691 + 10 * np.log10(np.sum(zr)) - 10
    keep2 = keep & (lk > rel)
    zg = np.mean(z[:, keep2], axis=1)
    return -0.691 + 10 * np.log10(np.sum(zg) + 1e-12)


def true_peak(x):
    x = np.atleast_2d(x)
    up = signal.resample_poly(x, 4, 1, axis=-1)
    return float(np.max(np.abs(up)))


def compress(x, threshold_db=-18, ratio=2.0, attack=0.02, release=0.18, makeup_db=0.0, sr=SR):
    """RMS 검출 소프트니 컴프레서. x: (ch, n). 스테레오 링크."""
    det = np.mean(x ** 2, axis=0)
    ca = np.exp(-1 / (attack * sr))
    env = one_pole_lp(det, ca)
    lvl = 10 * np.log10(env + 1e-12)
    over = lvl - threshold_db
    knee = 6.0
    gr = np.where(over <= -knee / 2, 0.0,
                  np.where(over >= knee / 2, over * (1 - 1 / ratio),
                           (1 - 1 / ratio) * (over + knee / 2) ** 2 / (2 * knee)))
    cr = np.exp(-1 / (release * sr))
    gr = one_pole_lp(gr, cr)
    g = undb(-gr + makeup_db)
    return x * g


def limit(x, ceiling=0.84, lookahead=0.004, release=0.08, sr=SR):
    """룩어헤드 피크 리미터 (ch, n)."""
    w = max(2, int(lookahead * sr))
    peak = np.max(np.abs(x), axis=0)
    need = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
    g = minimum_filter1d(need, size=2 * w + 1, mode="wrap")
    g = uniform_filter1d(g, size=w, mode="wrap")
    # 느린 복귀: 한 극 필터로 위쪽 변화만 늦춘다(아래쪽은 이미 룩어헤드로 처리)
    cr = np.exp(-1 / (release * sr))
    # 필터 초기 상태가 0이면 곡 머리가 묻히므로, 두 번 이어 붙여 걸고 뒤쪽을 쓴다(반복곡과도 맞물림)
    n = len(g)
    sm = one_pole_lp(np.concatenate([g, g]), cr)[n:]
    g = np.minimum(g, sm)  # 복귀는 느리게, 내려가는 쪽은 룩어헤드 값 그대로
    return x * g


def master(x, target_lufs=-16.0, ceiling_db=-1.5, loop=False, eq=True, comp=True, sr=SR):
    """x: (2, n). loop이면 두 번 이어 붙여 처리한 뒤 뒤쪽을 취해 이음매 상태가 맞도록 한다."""
    n = x.shape[-1]
    work = np.concatenate([x, x], axis=1) if loop else x
    work = highpass(work, 32, 2)
    if eq:
        # 2–5 kHz 귀 피로 대역을 조금 누르고, 공기감은 아주 살짝만
        work = peq(work, 3400, -0.8, 1.2)   # 귀 피로 대역은 살짝만 누르고
        work = shelf(work, 7000, 2.0, True)  # 공기감은 조금 올린다
        work = peq(work, 300, -1.0, 0.8)     # 저중역 탁함 정리
    if comp:
        work = compress(work, threshold_db=-20, ratio=1.8, attack=0.03, release=0.25)
    if loop:
        work = work[:, n:]
    # 라우드니스 맞추기 → 리미터 → 다시 확인(반복)
    for _ in range(3):
        lufs = integrated_lufs(work, sr)
        work = work * undb(target_lufs - lufs)
        work = limit(work, ceiling=undb(ceiling_db - 0.6))
        work = limit(work, ceiling=undb(ceiling_db - 0.6))
    tp = true_peak(work)
    if tp > undb(ceiling_db):
        work = work * (undb(ceiling_db) / tp)
    return work


def normalize_peak(x, peak_db=-3.0):
    p = np.max(np.abs(x))
    return x * (undb(peak_db) / max(p, 1e-9))
