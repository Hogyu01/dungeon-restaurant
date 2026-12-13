# 에셋 출처 및 라이선스

대회 제출용 AI 활용 기술 문서와 저작권 확인에 사용할 기록입니다. 외부 에셋을 추가할 때마다 이 문서를 함께 갱신합니다.

## 팀원 제작 에셋 배치 (2026-08-01 추가, 출처 확인 대기)

팀원이 만들어온 원본 8장(`~/Desktop/게임에셋/`)을 개별 타일/스프라이트/아이콘으로 잘라 `assets/`에 분류해 넣었다. 자른 목록과 매핑은 `assets/friend-asset-manifest.json`에 있다.

| 폴더 | 내용 | 개수 | 원본 파일 |
|---|---|---:|---|
| `assets/tiles/tileset/` | 나무/석재 바닥·벽·문·창문·벽난로·계단 (8×8 그리드, `tile_r{행}_c{열}`) | 64 | `581d4c7f30689f57.png` |
| `assets/tiles/furniture/` | 테이블·의자·카운터·조리대·화로·솥·게시판·선반·통·상자·자루·촛대·러그·식기 | 24 | `d6de3f6aecbc9ed9.png` |
| `assets/icons/dishes/` | 완성 요리 6종 | 6 | `2ec872ad24383013.png` |
| `assets/icons/ingredients/` | 고기·채소·버섯·허브·열매·광물 16종 | 16 | `Codex_..._08_51_25.png` |
| `assets/ui/` | 버튼 패널·게이지·테두리·체크/X 아이콘 | 14 | `Codex_..._08_51_10.png` |
| `assets/sprites/player_ai/` | 주인장 후보 4방향 걷기(각 4프레임) | 16 | `Codex_..._08_51_19.png` |
| `assets/sprites/guests_ai/rogue,knight,ranger,dwarf` | 손님 후보 4종(로그/기사/레인저/드워프) 4방향 정지 포즈 — 실제 `data/guests.json` 6종과 이름이 안 맞아 미사용 후보로 남겨둠 | 16 | `Codex_..._08_51_22.png` |

## 손님 6종 걷기 스프라이트 — `assets/sprites/guests_v2/` (2026-08-02, 확정)

`data/guests.json`이 정의한 손님 6종(`guest.human_adventurer`, `guest.dwarf_courier`, `guest.goblin_scholar`, `guest.slime_gourmand`, `guest.kobold_porter`, `guest.mushroom_traveler`) 이름에 정확히 맞춘 걷기 애니메이션 시트. 팀원이 직접 만들어 저장소에 놓았고(2026-08-02), 사용해도 된다고 확인받았다. **직접 손으로 크롭한 배치 2(`guests_ai/{archetype}/`)는 이 세트로 완전히 대체돼 삭제했다** — `guests_v2`가 이미 배경 투명 처리·1256×1256을 314×314씩 정확히 나눈 4×4 격자·`DOWN,LEFT,RIGHT,UP` 행 순서까지 다 되어 있어서 품질이 더 좋다.

| 파일 | 대응 archetype | 원본 정보 |
|---|---|---|
| `assets/sprites/guests_v2/human_adventurer_walk.png` | `guest.human_adventurer` (HUMAN) | 1256×1256, 4×4, frame 314×314 |
| `assets/sprites/guests_v2/dwarf_courier_walk.png` | `guest.dwarf_courier` (FRIENDLY_NON_HUMAN) | 〃 |
| `assets/sprites/guests_v2/goblin_scholar_walk.png` | `guest.goblin_scholar` (FRIENDLY_NON_HUMAN) | 〃 |
| `assets/sprites/guests_v2/slime_gourmand_walk.png` | `guest.slime_gourmand` (FRIENDLY_MONSTER) | 〃 |
| `assets/sprites/guests_v2/kobold_porter_walk.png` | `guest.kobold_porter` (FRIENDLY_NON_HUMAN) | 〃 |
| `assets/sprites/guests_v2/mushroom_traveler_walk.png` | `guest.mushroom_traveler` (FRIENDLY_NON_HUMAN) | 〃 |

격자·매핑 정의는 `assets/sprites/guests_v2/guest-sprites-v2.json`, 제작 메모는 `assets/sprites/guests_v2/README.md`에 있다. README에는 **"Generated with OpenAI built-in ImageGen on 2026-08-01"** 이라고 명시돼 있다 — 대회 제출용 AI 활용 공개 문서에 이 문구를 그대로 쓸 수 있다(단, 배치 1·3의 `Codex_...` 원본들도 같은 도구인지는 아직 별도 확인 필요).

이걸로 Requirement 34 AC1~2(최소 6종, 인간 1+·비인간/몬스터 3+)를 이름·종류 모두 만족한다.

## 팀원 제작 에셋 배치 3 (2026-08-02 추가) — 마지막 재료 아이콘 2종

`data/ingredients.json`의 `ingredient.griffin_egg`(표시 이름 "화염 도마뱀 고기", 고기류·매운맛)와 `ingredient.mimic_bean`(표시 이름 "산성 열매", 과일류·신맛)에 맞춰 받았다. 두 ID 모두 내부 코드명일 뿐 실제 표시 이름은 다르다는 점을 확인하고 요청했다.

| 파일 | 대응 ingredientId |
|---|---|
| `assets/icons/ingredients/ing-meat-fire-lizard.png` | `ingredient.griffin_egg` (화염 도마뱀 고기) |
| `assets/icons/ingredients/ing-fruit-acid.png` | `ingredient.mimic_bean` (산성 열매) |

이걸로 `data/ingredients.json` 10종 전부 대응하는 아이콘이 생겼다.

**남은 것 (에셋 내용 자체는 이제 완결, 아래는 여전히 결정/정리 작업):**
- **`Codex_..._08_51_*.png`, `2ec872ad...`, `581d4c7f...`, `d6de3f7a...` (배치 1·3 원본)의 생성 도구가 `guests_v2`와 같은 "OpenAI built-in ImageGen"인지 확인 필요.** `guests_v2/README.md`에 도구가 명시돼 있으니 같은 팀원이 같은 방식으로 만들었는지만 한 번 더 확인하면 배치 1·3도 출처 문서화가 끝난다.
- **아래 "확정한 기본 에셋 계열"(Kenney CC0 팩)과 계획이 겹친다.** 팀원 에셋을 실제로 쓸지 Kenney CC0를 기본으로 쓸지 아직 확정 안 됐다 — Task 32(PixiJS 렌더러) 통합 전에 하나로 정해야 한다.
- **정확한 격자로 안 잘려 있다(배치 1·3만 해당).** 원본이 AI가 만든 "레퍼런스 시트"라 칸 크기가 조금씩 들쭉날쭉해서, 자동 슬라이싱(윤곽 검출)으로 개별 파일마다 크기가 조금씩 다르다. `guests_v2`는 이미 정확한 314×314 격자라 해당 없음. 실제 32px 타일/64px 스프라이트로 맞추는 리사이즈는 Task 32에서 렌더러를 붙일 때 처리한다.
- **손님(`guests_v2`)·주인장(`player_ai`) 스프라이트가 9열(idle+걷기 8프레임) 계약이 아니라 4열(걷기 4프레임)이다.** idle을 frame 0 재사용으로 처리하거나 팀원에게 정지 프레임을 추가로 받아야 한다.
- **요리 6장과 실제 recipe ID(slime_stew 등) 매칭이 아직 안 됐다.**
- 마젠타 배경으로 받은 원본(배치 1·3)은 크로마키로 제거했지만 확대해 보면 아주 옅은 색 번짐이 한 겹 남아 있다 — 실사용 해상도(64px 이하)에서는 거의 안 보이는 수준이라 지금은 놔뒀다. `guests_v2`는 이미 깨끗하게 처리돼 있어 해당 없음.

## VFX·HUD 아이콘 — `assets/vfx/`, `assets/icons/hud/` (2026-08-02, 확정)

Kenney Particle Pack·Game Icons가 픽셀아트 톤과 안 맞아서(부드러운 블러 글로우, 흰색 벡터 실루엣) 대신 팀원이 같은 파이프라인으로 새로 그려줬다. 격자·프레임 정의는 `assets/feedback-assets.json`에 있다.

| 파일 | 용도 | 형식 |
|---|---|---|
| `assets/vfx/vfx-sale-success.png` | 판매 성공 반짝임 | 768×512, 3×2, frame 256×256, 6프레임, 12fps |
| `assets/vfx/vfx-cooking-success.png` | 조리 성공 김/반짝임 | 〃, 10fps |
| `assets/vfx/vfx-cooking-waste.png` | 조리 실패(Waste) 연기 | 〃, 10fps |
| `assets/vfx/vfx-order-failure.png` | 품절/시간초과 실망 표시 | 〃, 12fps |
| `assets/icons/hud/hud-gold.png` | 골드 아이콘 | 167×176 |
| `assets/icons/hud/hud-reputation.png` | 평판 아이콘(별+하트) | 176×168 |
| `assets/icons/hud/hud-timer.png` | 시간 아이콘(모래시계) | 118×176 |
| `assets/icons/hud/world-interaction-marker.png` | 상호작용 힌트 마커 | 101×176 |

전부 실제 투명 배경(코너 alpha=0)으로 이미 처리돼 있어 추가 크로마키 작업이 필요 없다.

## 확정한 기본 에셋 계열

| 용도 | 에셋 팩 | 제작자 | 라이선스 | 공식 주소 | 적용 상태 |
|---|---|---|---|---|---|
| 방·바닥·벽·가구·기본 아이콘 | Roguelike/RPG Pack | Kenney | CC0 1.0 | https://kenney.nl/assets/roguelike-rpg-pack | 사용 대상으로 확정 |
| 플레이어·모험가·손님 캐릭터 | Roguelike Characters | Kenney | CC0 1.0 | https://kenney.nl/assets/roguelike-characters | 보완 팩으로 확정 |
| 버튼·패널·게이지 | UI Pack (RPG Expansion) | Kenney | CC0 1.0 | https://kenney.nl/assets/ui-pack-rpg-expansion | 보완 팩으로 확정 |

세 팩 모두 Kenney 공식 배포 페이지에서 Creative Commons CC0로 표시되어 있다. CC0는 출처 표기를 의무화하지 않지만, 대회 제출 문서의 투명성을 위해 제작자와 주소를 기록한다.

## 폴더 정리 규칙

```text
assets/
├─ sprites/      # 플레이어·모험가·손님
├─ tiles/        # 바닥·벽·가구·게시판·조리대·카운터
├─ icons/        # 재료·요리·상태 아이콘
├─ ui/           # 버튼·패널·게이지
└─ ASSET_SOURCES.md
```

- 원본 파일 이름을 무작정 바꾸지 않는다.
- 게임에 실제 사용하는 파일만 저장소에 복사한다.
- 16×16 에셋은 정수 배율로 확대한다.
- 다른 출처의 에셋을 추가할 경우 제작자, 원본 URL, 라이선스, 수정 여부를 표에 추가한다.

## 필요한 에셋 체크리스트

### 방과 가구

- [x] 나무 또는 석재 바닥 타일 — `assets/tiles/tileset/`
- [x] 벽·모서리 타일 — `assets/tiles/tileset/`
- [x] 길드 게시판 — `assets/tiles/furniture/furniture-board.png`
- [x] 조리대·냄비·화로 — `furniture-stove.png`, `furniture-cauldron.png`, `furniture-prep-table.png`
- [x] 카운터·테이블·의자 — `furniture-counter.png`, `furniture-table.png`, `furniture-chair-*.png`
- [x] 문·상자·촛불 장식 — 타일셋 문/난로, `furniture-crate.png`, `furniture-chandelier.png`

### 캐릭터

- [~] 플레이어 걷기 스프라이트 — `assets/sprites/player_ai/`에 4방향×4프레임 있으나 9열(idle+8프레임) 포맷·행 순서(UP/LEFT/DOWN/RIGHT) 재정리 필요
- [ ] 모험가 루카
- [x] 손님 유형 3종 이상 — `assets/sprites/guests_v2/`에 `data/guests.json` 6종 전부 4방향 걷기 애니메이션으로 있음 (인간 1, 비인간/몬스터 5)

### 재료와 요리 아이콘

- [x] 육류 — `assets/icons/ingredients/ing-meat-*.png`, `ing-sausage.png`
- [x] 채소·버섯 — `ing-carrot.png`, `ing-cabbage.png`, `ing-mushroom-*.png`
- [x] 약초·열매 — `ing-herb-*.png`, `ing-berry-*.png`
- [x] 광물·수정 — `ing-ore-stone.png`, `ing-crystal-*.png`, `ing-geode-purple.png`
- [x] 완성 요리 — `assets/icons/dishes/`

### UI

- [x] 기본 버튼/패널 — `assets/ui/ui-panel-wood-*.png`, `ui-panel-dark-*.png`
- [x] 정보 패널 — `ui-panel-dark-large.png`
- [x] 인내심 게이지 — `ui-bar-*.png`
- [x] 일반·고급·희귀 등급 테두리 — `ui-frame-silver/gold/purple.png`
- [x] 성공·실패 상태 아이콘 — `ui-icon-check.png`, `ui-icon-cross.png`

## 기존 파일 확인 필요

`assets/sprites/player_walk.png`는 코드에서 LPC 워크사이클 스프라이트로 설명되어 있으나 저장소 안에 원출처와 라이선스 기록이 없다. 최종 제출 전 제작자·생성 도구·라이선스를 확인해 이 문서에 추가하거나, 위의 CC0 Kenney 캐릭터 에셋으로 교체해야 한다.

## 식당 월드 아트 — `assets/art/world/` (2026-12-11, 프로젝트 자체 제작)

외부 에셋을 쓰지 않고 `tools/draw-world-art.mjs`가 코드로 직접 그린 픽셀 아트다. 같은 코드를 다시 돌리면 바이트 단위로 같은 PNG가 나온다(난수·시간 미사용). 원본은 `assets/art/world/`에 있고, `tools/generate-assets.mjs`가 그대로 `assets/generated/art/`로 복사해 manifest(`sourceKind: PROJECT_GENERATED`, `license: PROJECT_OWNED`)에 올린다.

- 라이선스: PROJECT_OWNED (팀 소유, 외부 라이선스 없음)
- AI 활용 고지: 그리는 코드는 Claude(Anthropic, Claude Code)가 작성했다. 이미지 생성 모델은 쓰지 않았다.
- 검수: `reports/evidence/visual-review.json`에 asset별 PASS 기록(AI 보조 검수이며 사람 검수 아님).

| 파일 | 용도 |
|---|---|
| `floor-wood-a~d.png` | 홀 나무 바닥 32×32 변형 4종 |
| `floor-stone-a/b.png` | 주방 돌바닥 32×32 변형 2종 |
| `wall-face-a/b.png`, `wall-cap.png` | 윗벽 정면(벽돌+징두리), 벽 윗면 |
| `rug.png` | 테이블 줄 아래 러그 (16px 9분할로 늘려 씀) |
| `window.png`, `torch.png`, `banner.png`, `shelf.png`, `hanging-pots.png` | 벽 장식 |
| `barrel.png`, `crate.png`, `sack.png`, `plant.png`, `chair.png`, `candle.png` | 바닥 소품·의자·테이블 촛불 |
| `door.png`, `doormat.png`, `sign-construction.png` | 입구 문, 발매트, 확장 공사 표지 |
| `glow.png`, `vignette.png` | 조명 빛 번짐, 화면 가장자리 어둡게 |
| `order-bubble.png` | 손님 주문 말풍선 28×28 (안에 요리 아이콘을 얹음) |
| `title-scene.png` | 타이틀 화면 배경 (480×270, 2026-12-11 품질 1차에서 다시 그림: 캐릭터를 원래 크기로 합성해 번진 의자 스프라이트를 없앰) |
| `rug-green.png`, `rug-blue.png` | 테이블마다 색이 다른 러그 (`rug.png`와 같은 그리기 함수, 팔레트만 다름) |
| `rug-round.png` | 벽난로 앞 둥근 자주색 러그 96×64 |
| `fireplace.png`, `fire.png` | 홀 벽난로 64×64, 불꽃 애니메이션 3프레임 (24×22) |
| `bar-counter.png`, `keg-rack.png`, `stool.png` | 바 카운터 96×48, 술통 선반 64×48, 둥근 의자 |
| `barrel-table.png` | 장식용 통 탁자 32×40 (영업 테이블과 구분되는 모양) |
| `bookshelf.png`, `notice-board.png`, `chalkboard.png` | 책장 32×48, 게시판, 오늘의 메뉴 칠판 |
| `shield-swords.png`, `antlers.png` | 벽 장식 (방패와 칼, 사슴뿔) |
| `firewood.png`, `fern.png` | 장작 더미, 화분 고사리 |
| `table-items.png` | 테이블 위 소품 시트 96×16 (잔, 빵, 포도주, 수프, 주사위, 꽃병) |
| `emotes.png` | 손님 감정 아이콘 시트 80×16 (하트, 화남, 음표, 땀, 반짝임) |
| `cat.png` | 벽난로 앞 고양이 96×16 (잠자는 프레임) |
| `stove-gauge.png` | 화로 온도계(주방 시설) 16×24. 화덕 옆에 붙는다 |
| `chair-cushion.png`, `stool-cushion.png`, `bench-cushion.png` | 푹신한 긴의자(홀 시설): 방석 깐 의자·둥근 의자, 벽 앞 긴의자 64×32 (기본 의자 그리기 함수에 방석만 얹음) |
| `copper-shelf.png` | 구리 선반(창고 시설) 32×32, 벽에 건다 |
| `flower-box.png` | 창가 꽃화분(장식) 28×12, 창틀 아래에 붙는다 |
| `standing-lantern.png` | 등불 기둥(장식) 16×40 |
| `armchair.png` | 벽난로 안락의자(장식) 32×32, 오른쪽을 보는 그림을 좌우로 뒤집어 한 쌍으로 쓴다 |
| `rug-gold.png` | 금빛 양탄자(장식) 48×48, `rug.png`와 같은 9분할 |

`title-scene.png`은 위 타일·소품에 더해 팀원이 만든 캐릭터·테이블 스프라이트(`assets/generated/`의 주인장·드워프·슬라임·고블린·테이블 프레임)를 원래 크기 그대로 합성했다. 그 부분의 출처는 해당 스프라이트 항목을 따른다.

2026-12-12 품질 2차(식당 성장)에서 더한 9개 파일(`stove-gauge.png`~`rug-gold.png`)은 산 시설·장식이 방에 보이게 하는 그림이다. 역시 `tools/draw-world-art.mjs`가 코드로 그렸고 PROJECT_OWNED다. 이 9개는 `reports/evidence/visual-review.json` 검수 기록을 아직 새로 쓰지 않았다(사람 확인 후 `node tools/write-visual-review.mjs && node tools/promote-quality-gate.mjs`).

2026-12-11 품질 1차(월드 밀도)에서 더한 위 19개 파일도 모두 `tools/draw-world-art.mjs`가 코드로 직접 그렸다. 외부 이미지·상용 게임 아트·이미지 생성 모델은 쓰지 않았다. 라이선스는 위와 같이 PROJECT_OWNED.

## 효과음·배경음악 — `assets/generated/audio/` (2026-12-11, 프로젝트 자체 제작)

녹음, 외부 샘플, 사운드폰트, 음악 생성 모델 없이 `tools/audio-gen/`의 파이썬 코드(numpy·scipy)가 작곡·합성·믹스·마스터링하고 ffmpeg(libvorbis)로 OGG에 담았다. 선율·화성·편곡은 `tools/audio-gen/tracks.py`에 악보로 직접 적었고, 악기는 `instruments.py`에서 Karplus-Strong 현(류트·하프·피치카토·콘트라베이스), 가산 합성 관악기(플루트·오카리나·틴휘슬·아코디언), 비조화 배음 타악기(오르골·첼레스타·글로켄슈필·마림바·종), 합성 북으로 만든다. 잔향은 합성 임펄스 응답 컨볼루션이다. 시드를 고정해 다시 돌리면 같은 소리가 나온다. `npm run assets:audio`(= `python3 tools/audio-gen/build.py`)로 만들고 `index.json`에 측정값이 같이 적힌다.

- 형식: 배경음악·결과곡은 스테레오 44.1 kHz OGG Vorbis(q3, 약 112 kbps), 효과음은 모노 OGG(q4). 전체 4.6 MB.
- 음량: 배경음악 -16 LUFS(통합), 트루피크 -1.5 dBTP 이하. 반복곡은 꼬리를 곡 앞으로 감아 렌더해 이음매가 없고, 런타임이 `loopEnd`를 정확한 샘플 길이로 지정한다(Chromium 디코더가 끝에 붙이는 패딩을 건너뛰기 위해).
- 라이선스: PROJECT_OWNED (팀 소유, 외부 라이선스 없음)
- AI 활용 고지: 작곡·합성 코드는 Claude(Anthropic, Claude Code)가 작성했다. 음악·음성 생성 모델은 쓰지 않았다.
- 검수: 라우드니스, 트루피크, 반복 이음매, 2–5 kHz(귀 피로 대역) 비율, 효과음 앞뒤 딸깍 소리는 `tools/validate-audio-assets.mjs`가 자동 검사하고, ffmpeg가 있으면 파일을 직접 디코딩해 다시 잰다. 귀 대신 `tools/audio-gen/analyze.py`로 스펙트로그램을 그려 확인했다. **사람이 들어 보는 검수는 아직 안 했다** (`reports/evidence/audio-review.json` 상태 `PENDING_HUMAN_LISTENING`).

### 배경음악

| 파일 | 언제 | 길이·크기 | 곡 |
|---|---|---|---|
| `music-title.ogg` | 시작 화면 | 72.0초 · 946KB | 라장조 3/4 왈츠 100bpm 40마디. 하프 아르페지오 위 플루트 주제, B부에서 현 패드·오카리나·합창이 부풀었다 돌아온다 |
| `music-planning.ogg` | 준비 시간(길드 게시판·시장·메뉴) | 87.3초 · 1087KB | 바장조 4/4 88bpm 가벼운 스윙 32마디. 류트 핑거피킹, 콘트라베이스, 아코디언, 오카리나, 마지막엔 마림바가 겹친다 |
| `music-service.ogg` | 영업 시간 | 73.8초 · 877KB | 사장조 6/8 지그(점4분음표=104) 64마디. 첫 바퀴는 아코디언, 두 번째는 틴휘슬이 선율. 류트 뒷박·보드란·탬버린 |
| `music-rush.ogg` | 영업 중 '손님 몰림' 구간 | 54.9초 · 698KB | 마단조 4/4 140bpm 32마디. 피치카토 오스티나토, 16분 북, 엇박 아코디언, 빠른 플루트, 후반엔 째깍 우드블록 |
| `music-settlement.ogg` | 정산·결과 | 53.3초 · 694KB | 다장조 4/4 72bpm 16마디. 오르골 선율, 하프, 현 패드, 오카리나 대선율 |
| `stinger-victory.ogg` | 캠페인 승리 결과 창 | 10.4초 · 108KB | 라장조 하프 글리산도, 플루트·휘슬 팡파레, 글로켄슈필로 마무리 |
| `stinger-bankruptcy.ogg` | 파산·목표 미달 결과 창 | 11.7초 · 111KB | 라단조. 태엽이 풀리듯 느려지는 오르골과 낮은 현 패드 |

### 효과음

| 파일 | 언제 | 길이 | 소리 |
|---|---|---|---|
| `sfx-ui-click.ogg` | 버튼 누름 | 0.09초 | 나무를 톡 두드리는 짧은 소리 |
| `sfx-ui-hover.ogg` | 버튼 위에 마우스 올림 | 0.06초 | 아주 작은 톡 |
| `sfx-panel-open.ogg` | 설비 창·대화 창 열림 | 0.42초 | 종이 스치는 소리와 올라가는 하프 두 음 |
| `sfx-panel-close.ogg` | 창 닫힘 | 0.36초 | 내려가는 하프 두 음 |
| `sfx-order-arrive.ogg` | 손님 주문 들어옴 | 0.95초 | 카운터 종 '딩' |
| `sfx-cook-start.ogg` | 조리 시작 | 0.75초 | 팬에 올리는 '툭'과 지글거림 |
| `sfx-cook-perfect.ogg` | 타이밍 완벽 요리 | 1.05초 | 반짝이는 첼레스타 아르페지오 |
| `sfx-cook-success.ogg` | 요리 성공(보통) | 0.60초 | 마림바 두 음 올라감 |
| `sfx-cook-failure.ogg` | 요리 실패 | 0.80초 | 연기 '퓨'와 내려가는 마림바 |
| `sfx-order-complete.ogg` | 손님에게 판매 | 0.70초 | 접시 '쨍'과 동전 |
| `sfx-coin.ogg` | (예비) 돈 들어옴 | 0.45초 | 동전 두 개 |
| `sfx-purchase.ogg` | 시장에서 재료 구매 | 0.60초 | 동전 세 개와 주머니 |
| `sfx-upgrade.ogg` | 시설 확장 | 1.20초 | 망치 두 번과 올라가는 종 |
| `sfx-card-pick.ogg` | 업그레이드 카드·계약 선택 | 1.00초 | 카드 스침과 반짝이는 화음 |
| `sfx-guest-angry.ogg` | 기다리다 화난 손님 | 0.70초 | '흥!' 콧소리 |
| `sfx-reputation-up.ogg` | 완벽 요리 판매로 평판 상승, 해금 | 0.75초 | 올라가는 글로켄슈필 세 음 |
| `sfx-reputation-down.ogg` | 잘못 낸 음식을 끝내 못 바꿈 | 0.75초 | 내려가는 오르골 두 음 |
| `sfx-order-fail.ogg` | 잘못된 서빙, 품절, 버린 음식 | 0.42초 | 나무 '퉁' |
| `sfx-day-start.ogg` | 영업 시작 | 1.60초 | 문 종소리와 내려가는 가게 종 |
| `sfx-settlement.ogg` | 하루 정산 | 1.90초 | 따뜻한 마침 징글 |

## UI 아트 — `assets/ui-art/` (2026-12-11, 프로젝트 자체 제작)

화면 틀·버튼·양피지·배경 무늬·로고를 외부 이미지나 생성형 AI 없이 `tools/draw-ui-art.py`(Python + PIL)가 픽셀 단위로 직접 그린다. 난수 대신 좌표 해시만 써서 다시 돌리면 같은 그림이 나온다(`python3 tools/draw-ui-art.py`). CSS가 `border-image`(9-slice)·`background`로 2배 확대해 쓰며, 게임 로더(`asset-manifest.json`)를 거치지 않는 CSS 전용 그림이라 매니페스트에는 넣지 않았다.

- 라이선스: PROJECT_OWNED (팀 소유, 외부 라이선스 없음)
- AI 활용 고지: 그리는 코드는 Claude(Anthropic, Claude Code)가 작성했다. 이미지 생성 모델은 쓰지 않았다.

| 파일 | 크기 | 용도 |
|---|---|---|
| `frame-wood.png` | 32×32 (10px 9-slice) | 패널·모달·HUD 바의 나무 틀 + 놋쇠 모서리 |
| `frame-stage.png` | 40×40 (12px 9-slice) | 게임 화면과 타이틀 화면을 두르는 두꺼운 틀 |
| `button-ember.png`, `button-ember-pressed.png` | 16×16 (5px 9-slice) | 주 버튼(불씨 색) 기본·눌림 |
| `button-wood.png`, `button-wood-pressed.png`, `button-stone.png` | 16×16 (5px 9-slice) | 보조 버튼 기본·눌림, 돌 버튼(예비) |
| `parchment.png` | 48×48 (12px 9-slice) | 주문 쪽지, 시작 안내·결산·최종 결과 모달, 업그레이드 카드 |
| `bg-stone.png`, `bg-planks.png` | 64×48, 64×64 | 페이지 배경 돌벽, 패널 안쪽 나무판 (반복 무늬) |
| `divider.png`, `pin.png` | 96×7, 7×7 | 섹션 구분 장식 줄, 주문 쪽지 압정 |
| `logo-ko.png` | 66×23 | 타이틀 로고 "던전 식당" — 한글 네 글자를 13×15 격자에 손으로 찍은 픽셀 글자 |
| `logo-en.png` | 212×18 | 영어 로고 "DUNGEON RESTAURANT" — 아래 Silkscreen 글꼴(OFL)을 안티에일리어싱 없이 찍은 뒤 같은 외곽선·그라데이션을 입힘 |
| `map-icons.png` | 192×16 (16×16 × 12칸) | 판의 길 지도 아이콘: 개업, 평범한 영업, 장날, 소문, 길드 단체 예약, 축제 러시(등불), 미식 평론가, 정비하는 날(찻주전자), 원정대 연회(교차한 칼), 보물 상자, 결산의 날(장부와 왕관), 지금 위치(요리사 모자). `tools/draw-map-icons.py`(Python + PIL)가 문자 격자로 그린다 — 다시 돌리면 같은 PNG(`python3 tools/draw-map-icons.py`). 그리는 코드는 Claude가 작성, 이미지 생성 모델 미사용, PROJECT_OWNED |

## UI 아이콘 — `assets/ui-icons/` (2026-12-11, 프로젝트 자체 제작)

유물·카드·계열 태그·효과 칩·갈림길 사건 아이콘 73개(2026-12-12에 2차 콘텐츠용 39개 추가). 2026-12-13에 3차 콘텐츠·시작 특전·열린 보물 상자용 29개를 더 그렸고, 주인 확인 뒤 같은 날 게임에 연결했다(빌려 쓰던 아이콘 대체). 외부 이미지나 생성형 AI 없이 `tools/draw-ui-icons.py`(Python + PIL)에 글자 지도(한 글자 = 한 픽셀)로 직접 그렸다. 다시 돌리면 같은 그림이 나온다(`python3 tools/draw-ui-icons.py`). DOM `<img>`로만 쓰고 CSS가 2~6배로 키운다(`image-rendering: pixelated`). 게임 로더(`asset-manifest.json`)를 거치지 않아 매니페스트에는 넣지 않았다. 상용 게임 그림을 베끼거나 참고해 따라 그리지 않았다.

- 라이선스: PROJECT_OWNED (팀 소유, 외부 라이선스 없음)
- AI 활용 고지: 그리는 코드(픽셀 지도 포함)는 Claude(Anthropic, Claude Code)가 작성했다. 이미지 생성 모델은 쓰지 않았다.

| 파일 | 크기 | 용도 |
|---|---|---|
| `relic-*.png` (31개) | 16×16 | 유물 그림: 황동 초인종, 향신료 선반, 칠판 메뉴판, 모래시계, 행운의 동전, 선술집 노래책, 황금 국자, 왕의 장부, 모험가 깃발, 용의 화로 불씨. 2차(2026-12-12): 축제 등불, 넓은 차양, 소문 항아리, 단골 게시판, 새벽 주전자, 배고픈 미믹 상자, 꿀단지, 후추 분쇄기, 소금물 통, 발효 항아리, 구리 냄비 세트, 금빛 덮개, 마검 식칼, 사채업자 도장, 완납 도장, 주판, 흥정 저울, 시식 메뉴판, 끝없는 솥, 용병 외상장부, 수확달 부적 |
| `card-*.png` (12개) | 16×16 | 일반 카드 그림: 소문난 간판, 따뜻한 보리차, 길든 무쇠 팬, 단골 메뉴판, 주방장의 자존심. 2차: 문간 인사, 처마 등불줄, 손질 도마, 향신료 주머니, 셈 막대, 도매 주문서, 오늘의 특선 |
| `tag-hall.png`, `tag-kitchen.png`, `tag-ledger.png` | 16×16 | 카드 계열(홀·주방·장부) 태그 |
| `fx-guests.png`, `fx-quality.png`, `fx-timing.png`, `fx-variety.png`, `fx-rare.png`, `fx-arrival.png` | 16×16 | 효과·조건 칩(손님, 품질, 타이밍, 제값 한도·구매 한도, 희귀 확률, 도착일). 인내심·값·평판 칩은 기존 HUD 아이콘을 쓴다 |
| `fx-market.png` | 16×16 | 재료값(시장 가격) 효과 칩: 장바구니 (2차) |
| `incident-*.png` (20개) | 16×16 | 오늘의 갈림길 사건 그림(떠돌이 상인, 골목 축제, 몬스터 습격, 위생 감독관, 재료 품귀, 음유시인, 길드 미식가, 장대비, 견습 요리사, 경쟁 식당; 2차: 떠돌이 대장장이, 길 잃은 견습 모험가, 지하 창고 침수, 귀족의 연회 주문, 향신료 대상단, 길드 세금 징수원, 골목 점쟁이, 화로 옆 새끼고양이들, 유령 손님, 광장 요리 대회) |
| `relic-hall-crest.png`, `relic-kitchen-crest.png`, `relic-ledger-crest.png` | 16×16 | 3차 유물(2026-12-13): 홀 문장 깃발(빨간 방패 위 나무 탁자), 주방 문장 앞치마(초록 방패 위 냄비와 불), 장부 문장 인장(보라 방패 위 펼친 장부와 책갈피). 계열 태그 그림을 금테 방패에 올린 한 벌 |
| `relic-neighbor-pot.png`, `relic-guild-charter.png`, `relic-trophy-wall.png`, `relic-debtors-gambit.png`, `relic-ember-hearth.png` | 16×16 | 3차 유물(2026-12-13): 이웃의 냄비(빨간 보자기를 묶은 질그릇), 길드 면허장(나무 축 두루마리와 붉은 밀랍 인장), 전리품 벽(나무 판에 건 뿔 달린 해골), 빚쟁이의 배짱(금화 더미와 빨간 주사위), 잔불 화덕(돌 아궁이 속 잔불) |
| `card-quiet-corner.png`, `card-rope-line.png`, `card-mise-en-place.png`, `card-forager-basket.png`, `card-goodwill-jar.png`, `card-night-ledger.png`, `card-signed-contract.png` | 16×16 | 3차 일반 카드(2026-12-13): 조용한 구석자리(빨간 안락의자), 줄 안내 밧줄(놋쇠 기둥 둘과 붉은 밧줄), 밑준비(쟁반 위 손질한 재료 세 그릇), 채집 바구니(빨간 버섯과 허브를 담은 바구니), 인심 저금통(하트가 들어가는 돼지 저금통), 야간 장부(초승달과 별이 찍힌 남색 장부), 도장 찍힌 계약서(깃펜, 서명, 붉은 도장) |
| `incident-knight-order.png` … `incident-mushroom-rain.png` (10개) | 16×16 | 3차 갈림길 사건(2026-12-13): 떠돌이 기사단(깃털 달린 투구), 낡은 요리책(숟가락·포크가 박힌 가죽 책), 야시장(달밤의 보라 천막 노점과 등불), 경쟁 요리사의 도전장(칼이 꽂힌 편지), 고리대금업자의 제안(금화를 꿴 낚싯바늘), 이웃 잔치(깃발 줄 아래 층층 떡), 서리 내린 아침(눈송이), 용 목격담(산 위를 나는 붉은 용), 저주받은 솥(초록 거품이 끓는 무쇠 솥), 버섯 비(빗방울 아래 돋은 빨간 버섯) |
| `perk-nest-egg.png`, `perk-regulars.png`, `perk-heirloom-spices.png` | 16×16 | 시작 특전(2026-12-13): 비상금(둥지 속 금빛 알), 단골 명부(하트가 그려진 초록 명부), 물려받은 향신료 선반(선반 위 향신료 단지 셋) |
| `reward-chest-open.png` | 16×16 | 열린 보물 상자(2026-12-13): `ui-art/map-icons.png`의 닫힌 보물 상자와 같은 비율·색으로 뚜껑을 젖히고 금빛이 차오르는 모습. 상자가 열리는 순간 닫힌 상자 자리에 바꿔 넣을 그림 |

## 글꼴 — `assets/fonts/` (2026-12-11, SIL Open Font License 1.1)

라이선스 원문을 글꼴과 같은 폴더에 함께 둔다(OFL은 글꼴과 함께 배포할 때 라이선스 동봉을 요구한다).

| 파일 | 글꼴 | 저작권 | 라이선스 | 쓰는 곳 |
|---|---|---|---|---|
| `PixelifySans-Medium.ttf` | Pixelify Sans | Copyright 2021 The Pixelify Sans Project Authors (https://github.com/eifetx/Pixelify-Sans) | OFL 1.1 (`PixelifySans-OFL.txt`) | HUD·버튼·라벨의 라틴 글자. 한글이 없는 글꼴이라 CSS `unicode-range`로 라틴만 맡기고 한글은 시스템 한글 글꼴(맑은 고딕 등)로 넘긴다. 숫자는 아래 Silkscreen이 맡는다 |
| `Silkscreen-Regular.ttf` | Silkscreen | Copyright 2001 The Silkscreen Project Authors (https://github.com/googlefonts/silkscreen) | OFL 1.1 (`Silkscreen-OFL.txt`) | 픽셀 글꼴 자리의 숫자와 `% + , - . / : ×` (CSS `"Pixel Digits"`, 2026-12-11부터). Pixelify의 2·8, G·6이 작은 크기에서 헷갈려 숫자만 바꿨다. `logo-en.png`도 이 글꼴로 그렸다 |

## 손님 종류 배지와 색조 — 코드로 그림 (2026-12-12, 프로젝트 자체 제작)

그림 파일이 없다. `js/render/guest-badges.js`의 5×5 글자 지도(번개=급한 손님, 하트=단골, 별=미식 평론가, 두 사람=일행)를 `pixi-world-renderer.js`가 PIXI.Graphics 사각형으로 손님 머리 왼쪽에 그린다. 같은 그림의 손님이 여럿일 때 구별되도록 손님마다 옅은 색조(Pixi `tint`, 6가지)를 곱한다. 팀원이 그린 손님 스프라이트(`assets/generated/characters/*.png`)는 바꾸지 않았고 색만 곱한다. 손님 말풍선(짧은 한마디)도 그림 없이 Graphics와 글자로 그린다.

- 라이선스: PROJECT_OWNED (팀 소유, 외부 라이선스 없음)
- AI 활용 고지: 점 그림과 그리는 코드는 Claude(Anthropic, Claude Code)가 작성했다. 이미지 생성 모델은 쓰지 않았고, 상용 게임 그림을 베끼지 않았다.
