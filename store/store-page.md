# Steam 스토어 페이지 초안 / Store page draft

현재 빌드(0.44.0) 기준으로 썼다. 숫자(요리·재료·손님 수)는 콘텐츠가 늘면 함께 고친다. 로그라이트 요소가 들어가면 "특징"과 태그를 다시 본다.
Written for build 0.44.0. Update the counts when content grows, and revisit features and tags once the roguelite layer lands.

---

## 한국어

**게임 이름:** 던전 식당

**짧은 설명 (300자 이내):**
모험에 실패하고 빚만 남은 주인공이 던전 입구에 작은 식당을 엽니다. 길드 게시판에서 재료를 사고 오늘의 메뉴를 정한 뒤, 화로 앞에서 타이밍을 맞춰 요리하고 슬라임과 고블린 손님에게 직접 내어 주세요. 14일 안에 빚을 다 갚으면 승리입니다.

**게임 소개:**
던전 입구에는 지친 모험가와 배고픈 몬스터가 끊이지 않습니다. 당신의 식당 "마지막 화로"는 그들이 잠시 쉬어 가는 곳입니다.

아침에는 길드 게시판에서 그날 시장에 나온 재료를 고릅니다. 같은 재료도 품질 등급이 달라서, 좋은 재료로 만든 요리는 평판을 더 올려 줍니다. 메뉴와 수량을 확정하면 영업이 시작됩니다.

영업 중에는 손님이 자리에 앉자마자 주문합니다. 화로로 달려가 불 조절 타이밍을 맞추고, 완성된 요리를 들고 테이블까지 가져다주세요. 손님마다 기다릴 수 있는 시간이 다르고, 점심 러시에는 손님이 몰립니다.

하루가 끝나면 매출과 비용을 정산하고 빚을 갚습니다. 매일 세 장 중 한 장을 고르는 강화 카드, 의뢰, 시설 업그레이드로 식당을 키워 나가세요. 14일을 버텨 이기면 다음 도전 단계가 열려 더 빡빡한 규칙으로 다시 도전할 수 있습니다.

**특징:**
- 장보기, 메뉴 계획, 조리, 서빙, 정산이 하루 한 바퀴로 이어지는 경영 루프
- 화로 앞 타이밍 조리: 정확할수록 요리 품질이 오릅니다
- 개성 있는 손님 6종: 신참 모험가, 슬라임 미식가, 고블린 학자, 드워프 짐꾼 등
- 재료 품질 등급과 매일 바뀌는 시장
- 매일 고르는 강화 카드와 의뢰, 시설 업그레이드
- 14일 안에 빚 갚기, 이기면 쌓이는 도전 단계 5개
- 저장 슬롯 3개, 조작키 변경, 한국어와 영어 지원

**추천 태그:** 경영, 요리, 시뮬레이션, 픽셀 그래픽, 판타지, 캐주얼, 싱글 플레이어, 2D, 귀여운, 아늑한
(로그라이트 요소가 들어가면 "로그라이트"를 추가)

---

## English

**Title:** Dungeon Restaurant

**Short description (under 300 characters):**
A failed adventurer opens a tiny restaurant at the dungeon gate. Buy ingredients at the guild board, plan the day's menu, cook with good timing at the hearth and serve slimes and goblins yourself. Pay off your debt within 14 days to win.

**About the game:**
Tired adventurers and hungry monsters pass the dungeon gate all day. Your restaurant, The Last Hearth, is where they stop to eat.

Each morning you pick from what the market has at the guild board. The same ingredient comes in different quality grades, and better ingredients earn more reputation. Lock in your menu and portions, then open the doors.

During service, guests order as soon as they sit. Run to the hearth, hit the cooking timing, then carry the dish to their table. Every guest has their own patience, and the lunch rush brings a crowd.

When the day ends you settle revenue and costs and pay down your debt. Grow the restaurant with a daily pick of one upgrade card out of three, adventurer requests and facility upgrades. Survive all 14 days and the next challenge level unlocks with tighter rules.

**Features:**
- A daily loop of shopping, menu planning, cooking, serving and settlement
- Timing-based cooking at the hearth: better timing, better dishes
- Six kinds of guests, from rookie adventurers to slime gourmets and goblin scholars
- Ingredient quality grades and a market that changes every day
- Daily upgrade cards, adventurer requests and facility upgrades
- Pay off your debt in 14 days, then climb five challenge levels
- Three save slots, remappable keys, Korean and English

**Suggested tags:** Management, Cooking, Simulation, Pixel Graphics, Fantasy, Casual, Singleplayer, 2D, Cute, Cozy
(add Roguelite once that layer ships)

---

## 공통 설정 / Shared settings

| 항목 | 값 |
|---|---|
| 지원 언어 / Languages | 한국어(인터페이스, 자막), English (interface, subtitles). 음성 없음 / no voice |
| 성인 콘텐츠 / Mature content | 없음 / None. 폭력·성적 표현·도박 없음 |
| 플레이어 / Players | 싱글 플레이어 / Single-player |
| 컨트롤러 / Controller | 키보드·마우스. 게임패드는 아직 미지원 (Steam Input 설정 전까지 "부분 지원"도 표시하지 않음) |
| 플랫폼 / Platforms | Windows 64-bit, Linux 64-bit (SteamOS). macOS 빌드는 아직 없음 |

### 시스템 요구 사항 / System requirements

Electron 33(Chromium 130) 기준. 게임 자체는 가벼운 2D WebGL이라 그래픽 요구가 낮다.
Based on Electron 33 (Chromium 130). The game itself is light 2D WebGL.

| | 최소 / Minimum | 권장 / Recommended |
|---|---|---|
| OS | Windows 10 64-bit / Ubuntu 20.04 64-bit 이상 | Windows 11 64-bit / SteamOS 3 |
| CPU | 64-bit 듀얼코어 2 GHz | 쿼드코어 2.5 GHz |
| RAM | 4 GB | 8 GB |
| 그래픽 / Graphics | WebGL 2 지원 (DirectX 11 또는 OpenGL 3.3) | 2015년 이후 내장 그래픽 이상 |
| 저장 공간 / Storage | 400 MB | 400 MB |
| 해상도 / Display | 1280x720 | 1920x1080 |

Windows 7/8은 Electron 23부터 지원이 끊겨 넣지 않는다. Windows 7/8 are unsupported since Electron 23.

---

## 이미지 목록 / Image list

`python3 tools/draw-store-art.py`로 다시 만든다. 모두 직접 만든 픽셀 타이틀 장면(`assets/generated/art/title-scene.png`)과 OFL 글꼴(Pixelify Sans)로 만들었다.

| 파일 | 크기 | Steamworks 항목 |
|---|---|---|
| `store/capsules/header-capsule-920x430.png` | 920x430 | Header Capsule |
| `store/capsules/small-capsule-462x174.png` | 462x174 | Small Capsule |
| `store/capsules/main-capsule-1232x706.png` | 1232x706 | Main Capsule |
| `store/capsules/vertical-capsule-748x896.png` | 748x896 | Vertical Capsule |
| `store/capsules/library-capsule-600x900.png` | 600x900 | Library Capsule |
| `store/capsules/library-hero-3840x1240.png` | 3840x1240 | Library Hero (글자 없음) |
| `store/capsules/library-logo-1280x720.png` | 1280x720 투명 | Library Logo |
| `store/capsules/community-icon-184x184.png` | 184x184 | Community Icon |
| `desktop/icon.ico` | 16~256 | Client Icon / 실행 파일 아이콘 |

스크린샷(1920x1080, 최소 5장)은 화면 배치 개선이 끝난 뒤 `node tools/capture-store-screens.mjs`로 찍는다. 지금 배치는 1080p에서 좌우 여백이 커서 올리지 않았다. 계획한 장면: 타이틀, 손님이 앉은 영업, 화로 조리, 길드 게시판 시장, 정산 화면, 강화 카드 선택 (한국어·영어 각각).
Screenshots (1920x1080, at least 5) are captured with `node tools/capture-store-screens.mjs` after the layout update; the current layout leaves wide margins at 1080p.
