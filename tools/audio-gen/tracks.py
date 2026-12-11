"""던전 식당 배경음악 작곡. 멜로디·화성·편곡을 모두 여기에 직접 적었다.

각 함수는 Song을 만들어 음을 놓고 렌더한 스테레오 배열(2, n)과 메타데이터를 돌려준다.
"""
import numpy as np
from score import Song, seq, voice, bass_note, chord_tone, name_to_midi
from dsp import make_ir


def expand(chords_per_bar):
    """['D', 'A/C#', ['Am', 'D'], ...] → [(bar, beat_offset_in_bar_fraction, chord)]"""
    out = []
    for bar, c in enumerate(chords_per_bar):
        if isinstance(c, (list, tuple)):
            for i, s in enumerate(c):
                out.append((bar, i / len(c), len(c), s))
        else:
            out.append((bar, 0.0, 1, c))
    return out


def lay_pad(song, bus, inst, chords, bpb, vel=0.35, lo=50, hi=70, n=4, first_bar=0, **kw):
    prev = None
    for bar, frac, parts, sym in expand(chords):
        v = voice(sym, prev, lo, hi, n)
        prev = v
        beat = (first_bar + bar) * bpb + frac * bpb
        song.chord(bus, inst, v, beat, bpb / parts, vel, **kw)


def melody_bars(song, bus, inst, text, start_bar, bpb, **kw):
    return song.melody(bus, inst, text, start_bar * bpb, **kw)


# ======================================================================== 1. title

def title_theme():
    """타이틀: '던전 식당의 문'. 라장조 3/4 왈츠, 100bpm, 40마디.
    하프 아르페지오 위에 플루트가 노래하고, B부에서 현과 오카리나가 부풀었다가 돌아온다."""
    bpb = 3
    intro = ["Dmaj7", "Gmaj7", "Bm7", ["A7sus4", "A7"]]
    a = ["D", "A/C#", "Bm", "F#m/A", "G", "D/F#", "Em7", "A7",
         "D", "A/C#", "Bm", "D/A", "G", "A", "D", "D"]
    b = ["Gmaj7", "A", "F#m7", "Bm7", "Em7", "A", "Dmaj7", "D7",
         "Gmaj7", "Gm6", "D/A", ["A7sus4", "A7"]]
    a2 = ["D", "A/C#", "Bm", "F#m/A", "G", "A", "D", "A7sus4"]
    chords = intro + a + b + a2
    song = Song(100, bpb, len(chords), seed=11, humanize=0.008, ir=make_ir(2.6, (2.4, 2.1, 1.5, 0.9), seed=3))
    song.bus("harp", pan=-0.25, reverb=0.45, width=0.25, level=-20)
    song.bus("bass", pan=0.0, reverb=0.15, level=-23)
    song.bus("pad", pan=0.0, reverb=0.6, width=0.5, level=-24)
    song.bus("flute", pan=0.12, reverb=0.4, level=-17)
    song.bus("oca", pan=-0.15, reverb=0.45, level=-17)
    song.bus("cel", pan=0.35, reverb=0.55, level=-23)
    song.bus("choir", pan=0.0, reverb=0.7, width=0.4, level=-25)
    song.bus("drum", pan=0.0, reverb=0.3, level=-25)

    # 하프: 마디마다 근음-5음-옥타브-10도로 오르내리는 8분음표
    for bar, frac, parts, sym in expand(chords):
        if parts > 1 and frac > 0:
            continue
        r = bass_note(sym, 38)
        tones = [r, chord_tone(sym, 2, r + 1), chord_tone(sym, 0, r + 12), chord_tone(sym, 1, r + 13)]
        pattern = [0, 1, 2, 3, 2, 1]
        section_b = 20 <= bar < 32
        for i, idx in enumerate(pattern):
            vel = 0.55 if i == 0 else 0.4 + (0.08 if idx == 3 else 0)
            if section_b:
                vel *= 0.85
            song.note("harp", "harp", tones[idx], bar * bpb + i * 0.5, 0.9 if idx else 2.4, vel)
    # 저음: 마디 첫 박
    for bar, frac, parts, sym in expand(chords):
        if bar < 4:
            continue
        song.note("bass", "bass", bass_note(sym, 31) if bass_note(sym, 31) >= 33 else bass_note(sym, 31) + 12,
                  bar * bpb + frac * bpb, bpb / parts * 0.95, 0.6)
        if 20 <= bar < 32 and parts == 1:
            song.note("bass", "bass", chord_tone(sym, 2, 38), bar * bpb + 2, 0.9, 0.42)
    # 현 패드: 인트로는 여리게, B부에서 크게
    lay_pad(song, "pad", "pad", intro, bpb, vel=0.25, lo=54, hi=72)
    lay_pad(song, "pad", "pad", a, bpb, vel=0.22, lo=54, hi=72, first_bar=4)
    lay_pad(song, "pad", "pad", b, bpb, vel=0.42, lo=52, hi=74, first_bar=20)
    lay_pad(song, "pad", "pad", a2, bpb, vel=0.28, lo=54, hi=72, first_bar=32)
    lay_pad(song, "choir", "choir", b[8:], bpb, vel=0.35, lo=55, hi=72, first_bar=28)

    # 인트로 첼레스타: 주제의 첫 동기를 미리 들려준다
    melody_bars(song, "cel", "celesta", "R:3 R:3 F#6:2 E6:0.5 D6:0.5 E6:1.5 C#6:0.5 A5:1", 0, bpb, vel=0.5)
    a_mel = (
        "F#5:2 E5:0.5 D5:0.5 | E5:1.5 C#5:0.5 A4:1 | D5:2 B4:1 | A4:2 R:0.5 A4:0.5 | "
        "B4:1 D5:1 G5:1 | F#5:1.5 E5:0.5 D5:1 | E5:1 G5:1 F#5:0.5 E5:0.5 | E5:2.5 R:0.5 | "
        "F#5:2 E5:0.5 D5:0.5 | E5:1.5 C#5:0.5 A4:1 | D5:1 F#5:1 B5:1 | A5:2 F#5:1 | "
        "G5:1.5 F#5:0.5 E5:0.5 D5:0.5 | E5:1.5 D5:0.5 C#5:1 | D5:3 | R:2 A4:1"
    )
    melody_bars(song, "flute", "flute", a_mel, 4, bpb, vel=0.62, legato=0.97)
    b_mel = (
        "B4:2 A4:0.5 B4:0.5 | C#5:2 B4:0.5 C#5:0.5 | A4:1.5 F#4:0.5 A4:0.5 C#5:0.5 | D5:3 | "
        "G5:2 F#5:0.5 E5:0.5 | E5:1.5 C#5:0.5 A4:1 | F#5:1 E5:1 D5:1 | C5:2 A4:1 | "
        "B4:1 D5:1 F#5:1 | E5:1 D5:1 Bb4:1 | A4:2 F#4:0.5 A4:0.5 | D5:1.5 C#5:1.5"
    )
    melody_bars(song, "oca", "ocarina", b_mel, 20, bpb, vel=0.66, legato=0.97)
    # B부 후반에 플루트가 3도 위에서 대선율
    melody_bars(song, "flute", "flute", "D5:3 | Bb4:2 G4:1 | F#4:3 | E4:1.5 G4:1.5", 28, bpb, vel=0.42, legato=0.98)
    a2_mel = (
        "F#5:2 E5:0.5 D5:0.5 | E5:1.5 C#5:0.5 A4:1 | D5:1 F#5:1 B5:1 | A5:2 F#5:1 | "
        "G5:1.5 F#5:0.5 E5:1 | E5:1 D5:1 C#5:1 | D5:3 | R:3"
    )
    melody_bars(song, "flute", "flute", a2_mel, 32, bpb, vel=0.6, legato=0.97)
    melody_bars(song, "cel", "celesta", "R:3 R:3 R:3 R:3 R:3 R:3 R:1 A5:0.5 D6:0.5 F#6:1 | E6:1.5 R:1.5", 32, bpb, vel=0.42)
    # 북: B부 첫 박마다 낮게
    for bar in range(20, 32):
        song.drum("drum", "frame", bar * bpb, 0.5 if bar % 2 == 0 else 0.38)
        if bar % 4 == 3:
            song.drum("drum", "frame_hi", bar * bpb + 2.5, 0.25)
    return song, "타이틀: 라장조 3/4 왈츠. 하프 아르페지오 위 플루트 주제, B부에서 현·오카리나·합창이 부풀었다 돌아온다"


# ======================================================================== 2. planning

def planning_theme():
    """준비(길드 게시판): '모닥불 옆 게시판'. 바장조 4/4, 88bpm, 가벼운 스윙, 32마디.
    류트 핑거피킹과 아코디언 바닥, 오카리나가 쉬엄쉬엄 노래한다."""
    bpb = 4
    a = ["Fmaj7", "Dm7", "Gm7", "C7", "Fmaj7", "Am7", "Bbmaj7", ["C7sus4", "C7"]]
    a2 = ["Fmaj7", "Dm7", "Gm7", "C7", "Am7", "D7", ["Gm7", "C7"], "F"]
    b = ["Bbmaj7", "C", "Am7", "Dm7", "Gm7", "Am7", "Bb", ["C7sus4", "C7"]]
    chords = a + a2 + b + a
    song = Song(88, bpb, len(chords), seed=22, swing=0.14, humanize=0.009,
                ir=make_ir(1.8, (1.6, 1.3, 0.95, 0.6), seed=5), reverb_gain=0.9)
    song.bus("lute", pan=-0.3, reverb=0.25, level=-19)
    song.bus("bass", pan=0.05, reverb=0.1, level=-22)
    song.bus("acc", pan=0.3, reverb=0.35, level=-25)
    song.bus("oca", pan=0.08, reverb=0.35, level=-17)
    song.bus("mar", pan=-0.1, reverb=0.3, level=-21)
    song.bus("perc", pan=0.2, reverb=0.2, level=-29)

    prev = None
    for bar, frac, parts, sym in expand(chords):
        beat0 = bar * bpb + frac * bpb
        v = voice(sym, prev, 55, 70, 3)
        prev = v
        root = bass_note(sym, 43)
        fifth = chord_tone(sym, 2, root + 1)
        if parts == 1:
            picks = [(0, root, 0.62), (0.5, v[1], 0.38), (1, v[2], 0.42), (1.5, v[0], 0.35),
                     (2, fifth, 0.5), (2.5, v[1], 0.36), (3, v[2], 0.4), (3.5, v[0], 0.33)]
        else:
            picks = [(0, root, 0.6), (0.5, v[1], 0.38), (1, v[2], 0.4), (1.5, v[0], 0.34)]
        for off, m, vel in picks:
            song.note("lute", "lute", m, beat0 + off, 1.3 if off == 0 else 0.9, vel)
        # 콘트라베이스: 1박 근음, 3박 5음, 두 마디마다 반음 접근음
        broot = bass_note(sym, 31)
        if broot < 33:
            broot += 12
        song.note("bass", "bass", broot, beat0, 1.7 if parts == 1 else 1.7, 0.62)
        if parts == 1:
            song.note("bass", "bass", chord_tone(sym, 2, broot + 1) - 12 if chord_tone(sym, 2, broot + 1) > 50 else chord_tone(sym, 2, broot + 1),
                      beat0 + 2, 1.2, 0.5)
            nxt = chords[(bar + 1) % len(chords)]
            nxt = nxt[0] if isinstance(nxt, list) else nxt
            if bar % 2 == 1:
                target = bass_note(nxt, 31)
                target = target + 12 if target < 33 else target
                song.note("bass", "bass", target - 1, beat0 + 3.5, 0.45, 0.42)
        # 아코디언 바닥: 두 번째 A부터
        if bar >= 8:
            song.chord("acc", "accordion", voice(sym, None, 53, 67, 3), beat0, bpb / parts * 0.98, 0.32)
    a_mel = (
        "A4:1.5 C5:0.5 E5:1 D5:0.5 C5:0.5 | D5:2 R:1 A4:0.5 C5:0.5 | Bb4:1.5 D5:0.5 F5:1 E5:0.5 D5:0.5 | E5:2.5 R:1.5 | "
        "A5:1.5 G5:0.5 F5:1 E5:0.5 F5:0.5 | E5:2 C5:1 A4:1 | D5:1 F5:1 A5:1 G5:0.5 F5:0.5 | G5:3 R:1"
    )
    a2_mel = (
        "A4:1.5 C5:0.5 E5:1 D5:0.5 C5:0.5 | F5:2 R:1 E5:0.5 D5:0.5 | D5:1.5 Bb4:0.5 G4:1 A4:0.5 Bb4:0.5 | C5:3 R:1 | "
        "E5:1.5 G5:0.5 A5:1.5 G5:0.5 | F#5:2 E5:1 D5:1 | G5:1 F5:1 E5:1 Bb4:1 | A4:3 R:1"
    )
    b_mel = (
        "R:0.5 F5:0.5 D5:0.5 F5:0.5 A5:2 | G5:1.5 E5:0.5 C5:2 | R:0.5 E5:0.5 C5:0.5 E5:0.5 G5:2 | F5:1.5 D5:0.5 A4:2 | "
        "Bb4:1 D5:1 G5:1 F5:0.5 E5:0.5 | E5:1 C5:1 A4:2 | D5:1 F5:1 Bb5:1 A5:0.5 G5:0.5 | G5:2 F5:1 E5:1"
    )
    melody_bars(song, "oca", "ocarina", a_mel, 0, bpb, vel=0.62)
    melody_bars(song, "oca", "ocarina", a2_mel, 8, bpb, vel=0.62)
    melody_bars(song, "oca", "ocarina", b_mel, 16, bpb, vel=0.64)
    # 마지막 A: 마림바가 한 옥타브 아래에서 같이, 오카리나는 조금 여리게
    melody_bars(song, "oca", "ocarina", a_mel, 24, bpb, vel=0.5)
    melody_bars(song, "mar", "marimba", a_mel, 24, bpb, vel=0.55, transpose=-12, legato=0.6)
    # 타악기: 셰이커는 처음부터, 브러시는 9마디부터
    for bar in range(len(chords)):
        for e in range(8):
            song.drum("perc", "shaker", bar * bpb + e * 0.5, 0.32 if e % 2 else 0.2)
        if bar >= 8:
            song.drum("perc", "brush", bar * bpb + 1, 0.42)
            song.drum("perc", "brush", bar * bpb + 3, 0.46)
    return song, "준비 시간: 바장조 4/4 가벼운 스윙. 류트 핑거피킹, 아코디언, 오카리나, 콘트라베이스, 셰이커·브러시"


# ======================================================================== 3. service (jig)

def service_theme():
    """영업: '불 앞의 지그'. 사장조 6/8 지그, 점4분음표=104, 64마디(AABB 두 번).
    첫 바퀴는 아코디언, 두 번째 바퀴는 틴휘슬이 선율을 맡는다. 보드란과 류트가 박을 민다."""
    bpb = 6  # 8분음표 단위
    A = ["G", "G", "C", "D", "G", "Em", ["Am", "D"], "G"]
    B = ["Em", "C", "G", "D", "Em", "C", "D", "G"]
    form = A + A + B + B
    chords = form + form
    song = Song(312, bpb, len(chords), seed=33, humanize=0.006, ir=make_ir(1.6, (1.4, 1.1, 0.8, 0.5), seed=9),
                reverb_gain=0.8)
    song.bus("lead", pan=0.05, reverb=0.25, level=-17)
    song.bus("acc", pan=-0.05, reverb=0.22, level=-17)
    song.bus("accc", pan=-0.35, reverb=0.22, level=-24)
    song.bus("lute", pan=0.35, reverb=0.2, level=-22)
    song.bus("bass", pan=0.0, reverb=0.08, level=-21)
    song.bus("drum", pan=0.0, reverb=0.15, level=-20)
    song.bus("perc", pan=-0.25, reverb=0.15, level=-28)
    song.bus("pizz", pan=0.4, reverb=0.25, level=-23)

    a1 = ("D5:1 B4 G4 B4 D5 G5 | G5:2 D5:1 B4:2 D5:1 | E5:1 C5 E5 G5:2 E5:1 | F#5:1 A5 F#5 E5 D5 C5 | "
          "B4:1 D5 G5 B5:2 G5:1 | E5:1 G5 B5 G5:2 E5:1 | C5:1 E5 A5 F#5 E5 D5 | G5:3 R:1 B4:1 C5:1")
    a2 = ("D5:1 B4 G4 B4 D5 G5 | G5:2 D5:1 B4:2 D5:1 | E5:1 C5 E5 G5:2 E5:1 | F#5:1 A5 F#5 E5 D5 C5 | "
          "B4:1 D5 G5 B5:2 G5:1 | E5:1 G5 B5 G5:2 E5:1 | C5:1 E5 A5 F#5 A5 F#5 | G5:3 D5:1 E5:1 F#5:1")
    b1 = ("G5:1 E5 B4 E5:2 G5:1 | A5:1 G5 E5 C5:2 E5:1 | D5:1 G5 B5 D6:2 B5:1 | A5:1 F#5 D5 F#5 E5 D5 | "
          "E5:1 F#5 G5 B5:2 G5:1 | C6:1 B5 A5 G5 E5 C5 | D5:1 F#5 A5 A5 G5 F#5 | G5:3 R:1 G5:1 F#5:1")
    b2 = ("G5:1 E5 B4 E5:2 G5:1 | A5:1 G5 E5 C5:2 E5:1 | D5:1 G5 B5 D6:2 B5:1 | A5:1 F#5 D5 F#5 E5 D5 | "
          "E5:1 F#5 G5 B5:2 G5:1 | C6:1 B5 A5 G5 E5 C5 | D5:1 F#5 A5 A5 G5 F#5 | G5:3 B4:1 C5:1 C#5:1")
    tune = a1 + " | " + a2 + " | " + b1 + " | " + b2
    melody_bars(song, "acc", "accordion", tune, 0, bpb, vel=0.62, legato=0.9)
    melody_bars(song, "lead", "whistle", tune, 32, bpb, vel=0.64, legato=0.88)
    # 두 번째 바퀴 B부: 피치카토가 3도 아래 화음
    harm = ("B4:3 G4:3 | C5:3 A4:3 | B4:3 D5:3 | A4:3 F#4:3 | B4:3 G4:3 | E5:3 C5:3 | A4:3 F#4:3 | B4:3 R:3")
    melody_bars(song, "pizz", "pizz", harm, 48, bpb, vel=0.5)
    melody_bars(song, "pizz", "pizz", harm, 56, bpb, vel=0.5)

    for bar, frac, parts, sym in expand(chords):
        beat0 = bar * bpb + frac * bpb
        span = bpb / parts
        broot = bass_note(sym, 31)
        broot = broot + 12 if broot < 33 else broot
        # 베이스: 점4분음표마다 근음/5음
        song.note("bass", "bass", broot, beat0, 1.6, 0.66)
        if parts == 1:
            f5 = chord_tone(sym, 2, broot + 1)
            song.note("bass", "bass", f5 if f5 < 52 else f5 - 12, beat0 + 3, 1.6, 0.52)
        # 류트: 3·6번째 8분음표에 짧은 화음(뒷박)
        v = voice(sym, None, 55, 69, 3)
        for off in ((2, 5) if parts == 1 else (2,)):
            song.chord("lute", "lute", v, beat0 + off, 0.8, 0.36, strum=0.012)
        # 두 번째 바퀴: 아코디언이 뒷박 화음
        if bar >= 32:
            for off in ((1, 2, 4, 5) if parts == 1 else (1, 2)):
                song.chord("accc", "accordion", voice(sym, None, 53, 66, 3), beat0 + off, 0.7, 0.27)
    for bar in range(len(chords)):
        b0 = bar * bpb
        # 보드란: 강-약-약 강-약-약, 마디마다 살짝 다르게
        pattern = [(0, 0.78), (1, 0.3), (2, 0.42), (3, 0.62), (4, 0.3), (5, 0.4)]
        if bar % 4 == 3:
            pattern = [(0, 0.78), (2, 0.45), (3, 0.6), (3.5, 0.3), (4, 0.42), (5, 0.55)]
        for off, vel in pattern:
            song.drum("drum", "frame" if off in (0, 3) else "frame_hi", b0 + off, vel)
        if bar >= 32:
            song.drum("perc", "tamb", b0 + 3, 0.4)
            song.drum("perc", "tamb", b0 + 0, 0.25)
    return song, "영업 시간: 사장조 6/8 지그. 아코디언→틴휘슬 선율, 류트 뒷박, 콘트라베이스, 보드란·탬버린"


# ======================================================================== 4. rush

def rush_theme():
    """손님 몰림: '주문 폭주'. 마단조 4/4, 140bpm, 32마디.
    피치카토 오스티나토와 16분 북, 아코디언 엇박 화음 위로 플루트가 빠르게 달린다."""
    bpb = 4
    A = ["Em", "Em", "C", "D", "Em", "Em", "Am", "B7"]
    B = ["C", "D", "Bm", "Em", "C", "D", "B7sus4", "B7"]
    A2 = ["Em", "Em", "C", "D", "Em", "G", ["Am", "B7"], "Em"]
    C = ["Am", "Em", "Am", "B7", "C", "D", "B7sus4", "B7"]
    chords = A + B + A2 + C
    song = Song(140, bpb, len(chords), seed=44, humanize=0.005, ir=make_ir(1.5, (1.3, 1.0, 0.75, 0.45), seed=13),
                reverb_gain=0.8)
    song.bus("lead", pan=0.1, reverb=0.25, level=-17)
    song.bus("oca", pan=-0.1, reverb=0.3, level=-17)
    song.bus("mar", pan=-0.35, reverb=0.25, level=-19)
    song.bus("pizz", pan=0.35, reverb=0.2, level=-21)
    song.bus("acc", pan=-0.3, reverb=0.2, level=-24)
    song.bus("pad", pan=0.0, reverb=0.45, width=0.4, level=-25)
    song.bus("bass", pan=0.0, reverb=0.08, level=-21)
    song.bus("drum", pan=0.0, reverb=0.12, level=-19)
    song.bus("perc", pan=0.25, reverb=0.12, level=-27)
    song.bus("tick", pan=-0.2, reverb=0.15, level=-29)

    for bar, frac, parts, sym in expand(chords):
        beat0 = bar * bpb + frac * bpb
        span = bpb / parts
        root = chord_tone(sym, 0, 52)
        # 피치카토 8분: 근-5-옥-5 / 근-3-5-3
        arp = [chord_tone(sym, d, root) for d in (0, 2, 3, 2, 0, 1, 2, 1)]
        for i in range(int(span * 2)):
            song.note("pizz", "pizz", arp[i % 8], beat0 + i * 0.5, 0.4, 0.55 if i % 2 == 0 else 0.42)
        broot = bass_note(sym, 31)
        broot = broot + 12 if broot < 33 else broot
        # 베이스: 4분음표로 근-근-5-옥타브
        steps = [broot, broot, chord_tone(sym, 2, broot + 1), broot + 12]
        for i in range(int(span)):
            m = steps[i]
            if m > 55:
                m -= 12
            song.note("bass", "bass", m, beat0 + i, 0.8, 0.62 if i % 2 == 0 else 0.5)
        # 아코디언 엇박 짧은 화음 (A·A2부)
        if bar < 8 or 16 <= bar < 24:
            v = voice(sym, None, 55, 68, 3)
            for i in range(int(span)):
                song.chord("acc", "accordion", v, beat0 + i + 0.5, 0.32, 0.33)
    lay_pad(song, "pad", "pad", B, bpb, vel=0.35, lo=52, hi=71, first_bar=8, attack=0.25, release=0.6)
    lay_pad(song, "pad", "pad", C, bpb, vel=0.28, lo=52, hi=71, first_bar=24, attack=0.25, release=0.6)

    a_mel = ("E5:0.5 F#5 G5 B5 A5 G5 F#5 E5 | B5:1 G5:0.5 E5:0.5 B4:1.5 R:0.5 | C5:0.5 E5 G5 C6 B5 A5 G5 E5 | "
             "F#5:1 A5:0.5 F#5:0.5 D5:1.5 R:0.5 | E5:0.5 F#5 G5 B5 E6:1 D6:0.5 B5:0.5 | G5:0.5 A5 B5 G5 E5:1.5 R:0.5 | "
             "A5:0.5 G5 F#5 E5 C5 E5 A5 C6 | B5:1 D#5:1 F#5:1 A5:1")
    b_mel = ("G5:1.5 E5:0.5 C5:2 | A5:1.5 F#5:0.5 D5:2 | B5:1.5 F#5:0.5 D5:1 B4:1 | E5:3 R:1 | "
             "E5:0.5 G5:0.5 C6:1 B5:1 G5:1 | F#5:0.5 A5:0.5 D6:1 C6:1 A5:1 | B5:2 A5:1 E5:1 | D#5:2 F#5:1 B5:1")
    a2_mel = ("E5:0.5 F#5 G5 B5 A5 G5 F#5 E5 | B5:1 G5:0.5 E5:0.5 B4:1.5 R:0.5 | C5:0.5 E5 G5 C6 B5 A5 G5 E5 | "
              "F#5:1 A5:0.5 F#5:0.5 D5:1.5 R:0.5 | E5:0.5 F#5 G5 B5 E6:1 D6:0.5 B5:0.5 | G5:0.5 A5 B5 D6 B5:1.5 R:0.5 | "
              "A5:0.5 C6 B5 A5 F#5 A5 D#5 F#5 | E5:2 R:2")
    c_flute = ("A5:0.5 B5:0.5 C6:1 R:2 | G5:0.5 A5:0.5 B5:1 R:2 | C6:0.5 B5 A5 E5 C6:1 B5:0.5 A5:0.5 | B5:1 A5:0.5 F#5:0.5 D#5:2 | "
               "E5:0.5 G5:0.5 C6:1 R:2 | F#5:0.5 A5:0.5 D6:1 R:2 | E6:1 B5:1 A5:1 E5:1 | D#5:1 F#5:1 A5:1 B5:1")
    c_mar = ("R:2 E5:0.5 C5:0.5 A4:1 | R:2 G5:0.5 E5:0.5 B4:1 | R:4 | R:4 | "
             "R:2 G5:0.5 E5:0.5 C5:1 | R:2 A5:0.5 F#5:0.5 D5:1 | R:4 | R:4")
    melody_bars(song, "lead", "flute", a_mel, 0, bpb, vel=0.62, legato=0.85)
    melody_bars(song, "oca", "ocarina", b_mel, 8, bpb, vel=0.62, legato=0.95)
    melody_bars(song, "lead", "whistle", b_mel, 8, bpb, vel=0.3, legato=0.95, transpose=-12)
    melody_bars(song, "lead", "flute", a2_mel, 16, bpb, vel=0.62, legato=0.85)
    melody_bars(song, "lead", "flute", c_flute, 24, bpb, vel=0.6, legato=0.85)
    melody_bars(song, "mar", "marimba", c_mar, 24, bpb, vel=0.6)

    for bar in range(len(chords)):
        b0 = bar * bpb
        # 북: 낮은 프레임드럼 1·2.5·3박, 높은 북 16분 고스트
        for off, vel in ((0, 0.8), (1.5, 0.5), (2, 0.72), (3.5, 0.45)):
            song.drum("drum", "frame", b0 + off, vel)
        for s in range(16):
            if s % 4 == 0:
                continue
            song.drum("drum", "frame_hi", b0 + s * 0.25, 0.22 if s % 2 else 0.3)
        song.drum("perc", "tamb", b0 + 1, 0.42)
        song.drum("perc", "tamb", b0 + 3, 0.46)
        for e in range(8):
            song.drum("perc", "shaker", b0 + e * 0.5 + 0.25, 0.22)
        # 시계 째깍: A2·C부
        if bar >= 16:
            for q in range(4):
                song.drum("tick", "wood", b0 + q, 0.32 if q % 2 == 0 else 0.24)
    return song, "손님 몰림: 마단조 4/4 140bpm. 피치카토 오스티나토, 16분 북, 엇박 아코디언, 빠른 플루트, 후반엔 째깍 우드블록"


# ======================================================================== 5. settlement

def settlement_theme():
    """정산: '하루의 끝'. 다장조 4/4, 72bpm, 16마디. 오르골 선율, 하프, 현 패드, 오카리나 대선율."""
    bpb = 4
    chords = ["Cmaj7", "Am7", "Fmaj7", ["G7sus4", "G"], "Cmaj7", "Em7", "Fmaj7", "G",
              "Am7", "Em7", "Fmaj7", "Cmaj7/E", "Dm7", "G7", ["Em7", "Am7"], ["Dm7", "G7sus4"]]
    song = Song(72, bpb, len(chords), seed=55, humanize=0.01, ir=make_ir(2.8, (2.6, 2.2, 1.6, 1.0), seed=17))
    song.bus("box", pan=0.2, reverb=0.5, level=-17)
    song.bus("harp", pan=-0.3, reverb=0.45, width=0.2, level=-21)
    song.bus("pad", pan=0.0, reverb=0.6, width=0.5, level=-24)
    song.bus("bass", pan=0.0, reverb=0.2, level=-25)
    song.bus("oca", pan=-0.1, reverb=0.5, level=-20)
    lay_pad(song, "pad", "pad", chords, bpb, vel=0.3, lo=52, hi=70)
    for bar, frac, parts, sym in expand(chords):
        beat0 = bar * bpb + frac * bpb
        span = bpb / parts
        r = bass_note(sym, 36)
        tones = [r, chord_tone(sym, 2, r + 1), chord_tone(sym, 0, r + 12), chord_tone(sym, 1, r + 13), chord_tone(sym, 3, r + 13)]
        pat = [0, 1, 2, 3, 4, 3, 2, 1]
        for i in range(int(span * 2)):
            song.note("harp", "harp", tones[pat[i]], beat0 + i * 0.5, 1.2, 0.42 if i else 0.5)
        broot = bass_note(sym, 31)
        broot = broot + 12 if broot < 33 else broot
        song.note("bass", "bass", broot, beat0, span * 0.95, 0.5)
    box = ("G5:1.5 E5:0.5 C5:1 D5:1 | E5:3 R:1 | A5:1.5 G5:0.5 F5:1 E5:1 | D5:3 R:1 | "
           "G5:1.5 E5:0.5 C6:1 B5:1 | G5:3 R:1 | A5:1.5 G5:0.5 F5:1 A5:1 | G5:3 R:1 | "
           "C6:1.5 B5:0.5 A5:1 E5:1 | E5:1.5 D5:0.5 B4:2 | C5:1 F5:1 A5:1 C6:1 | B5:2 G5:2 | "
           "A5:1.5 F5:0.5 D5:1 F5:1 | G5:1 F5:1 D5:1 B4:1 | E5:2 C5:2 | D5:2 R:2")
    melody_bars(song, "box", "musicbox", box, 0, bpb, vel=0.62)
    oca = "E4:2 A4:2 | G4:4 | A4:2 C5:2 | B4:4 | A4:3 F4:1 | G4:2 B4:2 | G4:2 A4:2 | F4:2 G4:2"
    melody_bars(song, "oca", "ocarina", oca, 8, bpb, vel=0.5, legato=0.98)
    return song, "정산: 다장조 4/4 72bpm. 오르골 선율, 하프 아르페지오, 현 패드, 오카리나 대선율"


# ======================================================================== 6. stingers

def victory_stinger():
    bpb = 4
    song = Song(100, bpb, 3, loop=False, tail=3.2, seed=66, humanize=0.003, ir=make_ir(2.6, (2.4, 2.0, 1.5, 0.9), seed=19))
    song.bus("harp", pan=-0.3, reverb=0.45, width=0.3, level=-20)
    song.bus("pad", pan=0.0, reverb=0.55, width=0.5, level=-21)
    song.bus("lead", pan=0.1, reverb=0.4, level=-16)
    song.bus("bell", pan=0.3, reverb=0.55, level=-22)
    song.bus("drum", pan=0.0, reverb=0.3, level=-21)
    song.bus("bass", pan=0.0, reverb=0.2, level=-22)
    # 하프 글리산도 D4→D6
    scale = [62, 64, 66, 67, 69, 71, 73, 74, 76, 78, 79, 81, 83, 85, 86]
    for i, m in enumerate(scale):
        song.note("harp", "harp", m, i * 0.0667, 2.0, 0.35 + 0.02 * i, jitter=False)
    for i in range(6):
        song.drum("drum", "frame", i * 0.125, 0.25 + 0.06 * i, jitter=False)
    song.drum("drum", "frame", 1.0, 0.85, jitter=False)
    song.drum("drum", "frame", 6.0, 0.8, jitter=False)
    song.chord("pad", "pad", voice("D", None, 50, 69), 0, 2, 0.4, attack=0.3)
    song.chord("pad", "pad", voice("G/D", None, 50, 69), 2, 1, 0.42, attack=0.15)
    song.chord("pad", "pad", voice("A7/D", None, 50, 69), 3, 1, 0.44, attack=0.15)
    song.chord("pad", "pad", voice("D", None, 50, 72), 4, 6, 0.48, attack=0.15, release=2.0)
    song.note("bass", "bass", 38, 1, 3, 0.6)
    song.note("bass", "bass", 38, 4, 6, 0.65)
    song.melody("lead", "flute", "R:1 A5:0.5 A5:0.5 D6:1 | B5:0.5 C#6:0.5 | D6:4", 0, vel=0.66, legato=0.92)
    song.melody("lead", "whistle", "R:1 F#5:0.5 F#5:0.5 A5:1 | G5:0.5 A5:0.5 | F#5:4", 0, vel=0.45, legato=0.92)
    for i, m in enumerate([74, 78, 81, 86]):
        song.note("bell", "glock", m, 4 + i * 0.25, 2.0, 0.5)
    return song, "승리: 라장조 하프 글리산도와 플루트 팡파레, 종소리로 마무리"


def bankruptcy_stinger():
    bpb = 4
    song = Song(66, bpb, 2.25, loop=False, tail=3.5, seed=77, humanize=0.004, ir=make_ir(2.8, (2.6, 2.2, 1.6, 1.0), seed=23))
    song.bus("box", pan=0.15, reverb=0.55, level=-17)
    song.bus("pad", pan=0.0, reverb=0.6, width=0.5, level=-21)
    song.bus("bass", pan=0.0, reverb=0.25, level=-24)
    song.chord("pad", "pad", voice("Dm", None, 50, 67), 0, 1.5, 0.38, attack=0.4)
    song.chord("pad", "pad", voice("Bb", None, 50, 67), 1.5, 1.5, 0.38, attack=0.3)
    song.chord("pad", "pad", voice("Gm6", None, 50, 67), 3, 1.5, 0.36, attack=0.3)
    song.chord("pad", "pad", voice("A7", None, 50, 67), 4.5, 1.5, 0.36, attack=0.3)
    song.chord("pad", "pad", voice("Dm", None, 50, 69), 6, 3, 0.4, attack=0.4, release=2.5)
    for beat, m in ((0, 38), (1.5, 34), (3, 31), (4.5, 33), (6, 38)):
        song.note("bass", "bass", m, beat, 1.5 if beat < 6 else 3, 0.5)
    # 오르골이 태엽이 풀리듯 조금씩 늦어진다
    notes = [("A5", 0, 0.62), ("F5", 0.75, 0.55), ("D5", 1.5, 0.58), ("F5", 2.4, 0.5), ("E5", 3.0, 0.55),
             ("D5", 3.9, 0.5), ("C#5", 4.6, 0.55), ("E5", 5.4, 0.45), ("D5", 6.3, 0.6)]
    for nm, beat, vel in notes:
        song.note("box", "musicbox", name_to_midi(nm), beat, 1.5, vel, jitter=False)
    return song, "파산: 라단조. 태엽이 풀리듯 느려지는 오르골과 낮은 현 패드"


TRACKS = [
    ("bgm.title", "music-title", title_theme),
    ("bgm.planning", "music-planning", planning_theme),
    ("bgm.service", "music-service", service_theme),
    ("bgm.rush", "music-rush", rush_theme),
    ("bgm.settlement", "music-settlement", settlement_theme),
]
STINGERS = [
    ("stinger.victory", "stinger-victory", victory_stinger),
    ("stinger.bankruptcy", "stinger-bankruptcy", bankruptcy_stinger),
]
