"""던전식당 경로 지도(판의 길) 칸 아이콘을 코드로 직접 그린다.

외부 이미지나 생성형 AI 없이 16×16 픽셀 글자 지도를 손으로 찍어 만든다. 결과는
assets/ui-art/map-icons.png 한 장(가로로 이어 붙인 시트)이고, CSS(css/route-map.css)가
background-position으로 한 칸씩 잘라 3배로 키워 쓴다(image-rendering: pixelated).
같은 코드를 다시 돌리면 같은 그림이 나온다.

사용법: python3 tools/draw-map-icons.py
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "ui-art"
SIZE = 16

# ------------------------------------------------------------------ 팔레트 (draw-ui-art.py와 같은 계열)
PALETTE = {
    "o": "#140c0a",  # 외곽선
    "w": "#f3e6c4",  # 크림
    "g": "#b9b2a6",  # 밝은 회색
    "d": "#6b6560",  # 어두운 회색
    "b": "#4d301c",  # 진한 나무
    "B": "#7d5230",  # 나무
    "l": "#b07a44",  # 밝은 나무
    "k": "#875c21",  # 놋쇠 어둠
    "y": "#e2b14f",  # 놋쇠
    "Y": "#ffe6a3",  # 놋쇠 반짝임
    "m": "#6e1f1a",  # 진한 빨강
    "r": "#b8352a",  # 빨강
    "R": "#e0614a",  # 밝은 빨강
    "f": "#d0682a",  # 불씨
    "F": "#ffd08a",  # 불꽃 노랑
    "G": "#3f7a34",  # 초록
    "H": "#7fb85a",  # 밝은 초록
    "u": "#35558f",  # 파랑
    "U": "#6f97d8",  # 밝은 파랑
    "p": "#5d3680",  # 보라
    "P": "#9a6cc0",  # 밝은 보라
    "s": "#e8e2d6",  # 김
}

# 칸 종류 순서 = 시트의 가로 순서(css/route-map.css의 --icon 번호와 같다).
ICONS = {
    # 개업: 문에 걸린 "영업중" 나무 간판
    "start": [
        "................",
        ".......oo.......",
        "......o..o......",
        ".....o....o.....",
        "....o......o....",
        "..oooooooooooo..",
        "..oBBBBBBBBBBo..",
        "..oBllllllllBo..",
        "..oBlwwlwwwlBo..",
        "..oBllllllllBo..",
        "..oBlwwwlwwlBo..",
        "..oBllllllllBo..",
        "..oBBBBBBBBBBo..",
        "..oooooooooooo..",
        "................",
        "................",
    ],
    # 평범한 영업: 김이 나는 스튜 그릇
    "service": [
        "................",
        ".....s....s.....",
        "......s....s....",
        ".....s....s.....",
        "......s....s....",
        "................",
        ".oooooooooooooo.",
        ".offFfffFffFffo.",
        ".oBBBBBBBBBBBBo.",
        ".oBllllllllllBo.",
        "..oBllllllllBo..",
        "...oBBBBBBBBo...",
        "....oooooooo....",
        "......oBBo......",
        ".....oooooo.....",
        "................",
    ],
    # 장날: 동전이 박힌 장바구니 자루
    "market": [
        "................",
        "......oooo......",
        ".....oyYyko.....",
        "......okko......",
        ".....oBBBBo.....",
        "....oBllllBo....",
        "...oBllllllBo...",
        "..oBlloooollBo..",
        "..oBloyYYyolBo..",
        "..oBloyookolBo..",
        "..oBloyYYkolBo..",
        "..oBlloooollBo..",
        "...oBllllllBo...",
        "....oBBBBBBo....",
        ".....oooooo.....",
        "................",
    ],
    # 소문: 물음표가 적힌 말풍선
    "event": [
        "................",
        "...oooooooooo...",
        "..owwwwwwwwwwo..",
        ".owwwwoooowwwwo.",
        ".owwwopppopwwwo.",
        ".owwwwwwwopwwwo.",
        ".owwwwwwopwwwwo.",
        ".owwwwwopwwwwwo.",
        ".owwwwwopwwwwwo.",
        ".owwwwwwwwwwwwo.",
        "..owwwwopwwwwo..",
        "...oowwwwwwoo...",
        ".....owwoooo....",
        "....owwo........",
        "....oo..........",
        "................",
    ],
    # 길드 단체 예약: 길드 문장 방패
    "guild": [
        "................",
        "..oooooooooooo..",
        "..ouuuuuuuuuuo..",
        "..ouUUUuuUUUuo..",
        "..ouUyyyyyyUuo..",
        "..ouUyYYYYyUuo..",
        "..ouuyYkkYyuuo..",
        "..ouuyYkkYyuuo..",
        "...ouyYYYYyuo...",
        "...ouuyyyyuuo...",
        "....ouuuuuuo....",
        ".....ouUUuo.....",
        "......ouuo......",
        ".......oo.......",
        "................",
        "................",
    ],
    # 축제 러시: 불 밝힌 종이 등롱
    "festival": [
        ".......oo.......",
        "......oyyo......",
        ".....oooooo.....",
        "....okyyyyko....",
        "...oorrrrrroo...",
        "..orRrFFFFrRro..",
        "..orRFFYYFFRro..",
        "..orRFYYYYFRro..",
        "..orRFFYYFFRro..",
        "..orRrFFFFrRro..",
        "...oorrrrrroo...",
        "....okyyyyko....",
        ".....oooooo.....",
        ".......oo.......",
        "......orro......",
        ".......oo.......",
    ],
    # 미식 평론가: 별 훈장과 깃펜
    "critic": [
        "................",
        "...........oo...",
        "..........owwo..",
        ".........owwgo..",
        "........owwgo...",
        ".......owwgo....",
        "......ooggo.....",
        "......oyoo......",
        "....ooyYyoo.....",
        "..ooyyYYYyyoo...",
        "...oyYYYYYyo....",
        "....okYYYko.....",
        "....okyoyko.....",
        "...okyo.oyko....",
        "...ooo...ooo....",
        "................",
    ],
    # 정비하는 날: 김이 나는 찻주전자
    "rest": [
        "................",
        "......s.s.......",
        ".......s.s......",
        "......s.s.......",
        "......oooo......",
        ".....oGHHGo.....",
        "..ooooooooooo...",
        ".oGo.oGHHHHGo...",
        ".oGo.oGHHHHHGooo",
        "..ooGoGHHHHHGoHo",
        "....oGGHHHHGGoo.",
        "....oGGGGGGGGo..",
        ".....oGGGGGGo...",
        "......oooooo....",
        "................",
        "................",
    ],
    # 원정대 연회: 엇갈린 두 칼과 핏빛 방패
    "elite": [
        "................",
        ".oo..........oo.",
        ".ogo........ogo.",
        "..ogo......ogo..",
        "...ogo....ogo...",
        "....ogooooogo...",
        ".....ormmrgo....",
        ".....omRRmo.....",
        "....ogmRRmgo....",
        "...ogormmrogo...",
        "..okko.oo.okko..",
        ".okyko....okyko.",
        ".oyko......okyo.",
        ".ooo........ooo.",
        "................",
        "................",
    ],
    # 보물 상자: 놋쇠 띠를 두른 궤짝
    "treasure": [
        "................",
        "................",
        "...oooooooooo...",
        "..oBllllllllBo..",
        ".oBlllyyyylllBo.",
        ".oBBBByYYyBBBBo.",
        ".oooooyYYyooooo.",
        ".okyyyoYYoyyyko.",
        ".oBllloyyollllo.",
        ".oBlllloolllBlo.",
        ".oBllllllllllBo.",
        ".okyyyyyyyyyyko.",
        ".oBBBBBBBBBBBBo.",
        ".oooooooooooooo.",
        "................",
        "................",
    ],
    # 결산의 날: 봉인 찍힌 장부와 왕관
    "boss": [
        "................",
        "....o.o..o.o....",
        "....oyoyyoyo....",
        "....oyyYYyyo....",
        "....ookkkkoo....",
        "..oooooooooooo..",
        ".omrrrrrrrrrrwo.",
        ".omrRRRRRRRRrwo.",
        ".omrRoyyyyoRrwo.",
        ".omrRoyYYyoRrwo.",
        ".omrRoyyyyoRrwo.",
        ".omrRRRRRRRRrwo.",
        ".ommmmmmmmmmmmo.",
        ".owwwwwwwwwwwwo.",
        "..oooooooooooo..",
        "................",
    ],
    # 지금 있는 곳 표시: 요리사 모자
    "here": [
        "................",
        "....ooo..ooo....",
        "...owwwoowwwo...",
        "..owwwwwwwwwwo..",
        "..owwwwgwwwwwo..",
        "..owwwwwwwgwwo..",
        "...owwwwwwwwo...",
        "....owwwwwwo....",
        "....ogwgwgwo....",
        "....owgwgwgo....",
        "....oooooooo....",
        "....offffffo....",
        ".....oooooo.....",
        "................",
        "................",
        "................",
    ],
}


def rgba(hex_color):
    value = int(hex_color.lstrip("#"), 16)
    return ((value >> 16) & 255, (value >> 8) & 255, value & 255, 255)


def draw():
    sheet = Image.new("RGBA", (SIZE * len(ICONS), SIZE), (0, 0, 0, 0))
    for index, (name, rows) in enumerate(ICONS.items()):
        assert len(rows) == SIZE, f"{name}: {len(rows)} rows"
        for y, row in enumerate(rows):
            assert len(row) == SIZE, f"{name} row {y}: {len(row)} chars"
            for x, char in enumerate(row):
                if char == ".":
                    continue
                sheet.putpixel((index * SIZE + x, y), rgba(PALETTE[char]))
    OUT.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT / "map-icons.png", optimize=True)
    print(f"wrote assets/ui-art/map-icons.png {sheet.width}x{sheet.height} ({', '.join(ICONS)})")


if __name__ == "__main__":
    draw()
