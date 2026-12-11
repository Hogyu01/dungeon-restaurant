# 스팀 출시 준비 목록

마지막 확인: 2026-12-11, 빌드 0.44.0.
표시: **[호규]** 호규만 할 수 있는 일 (계정, 돈, 법적 서류, 제출). **[준비됨]** 저장소에 이미 있는 것. **[남음]** 아직 만들어야 하는 것.

Steamworks 수수료, 세금, 심사 기간 같은 조건은 바뀔 수 있으니 진행할 때 Steamworks 문서에서 다시 확인한다.

---

## 1. 계정과 서류 (전부 호규)

1. **[호규]** Steamworks 파트너 가입 (partner.steamgames.com). 개인 또는 사업자 정보 입력.
2. **[호규]** Steam Distribution Agreement 등 약관 동의와 서명.
3. **[호규]** 은행 계좌 정보 입력 (정산 받을 계좌).
4. **[호규]** 세금 인터뷰 (미국 세금 양식 W-8BEN 등). 한국 거주자는 한미 조세조약 원천징수율 적용을 위해 납세자 번호가 필요할 수 있다.
5. **[호규]** 신원 확인 (본인 인증 서류).
6. **[호규]** 앱 등록비(Steam Direct fee) 결제. 앱 하나당 100달러이고, 게임 매출이 1,000달러를 넘으면 돌려받는다.
7. **[호규]** 결제 후 새 앱의 App ID와 Depot ID 받기. 이 번호는 저장소에 커밋하지 않아도 되지만, 커밋해도 비밀은 아니다. 빌드 계정 비밀번호와 Steam Guard 코드는 절대 커밋하지 않는다.

가입과 서류 확인에 며칠 걸린다. 등록비를 낸 날부터 출시까지 최소 30일, "Coming Soon" 페이지 공개부터 출시까지 최소 2주가 필요하다(진행 때 Steamworks 문서로 다시 확인). 출시일을 잡을 때 이 기간을 먼저 뺀다.

## 2. 빌드 (준비됨)

| 할 일 | 명령 | 상태 |
|---|---|---|
| 데스크톱 실행 (개발) | `npm run desktop:start` | [준비됨] |
| 리눅스·윈도우 폴더 빌드 | `npm run desktop:pack` (`--platform win32` 또는 `linux`로 하나만) | [준비됨] |
| 헤드리스 실행 확인 | `npm run desktop:smoke` (`--qa`를 붙이면 경영 UI 자동 검사 7개까지) | [준비됨] |
| 스토어 스크린샷 | `node tools/capture-store-screens.mjs` | [준비됨] 화면 배치 개선 뒤 다시 찍기 |
| 스토어 캡슐 이미지 | `python3 tools/draw-store-art.py` | [준비됨] |

빌드 결과 폴더 (Steam depot에 그대로 올린다):

```
dist/desktop/
  Dungeon Restaurant-win32-x64/   DungeonRestaurant.exe, resources/app.asar, Electron 런타임
  Dungeon Restaurant-linux-x64/   dungeon-restaurant, resources/app.asar, Electron 런타임
```

- 게임 파일은 `resources/app.asar` 하나에 묶여 있다. 도구, 보고서, 문서, node_modules, 스토어 자료는 빠진다.
- 윈도우 실행 파일 아이콘과 버전 정보는 resedit로 넣는다 (wine 없이). 윈도우 빌드는 아직 실제 윈도우에서 실행해 보지 않았다. **[남음]** 윈도우 PC에서 한 번 실행 확인.
- 저장은 각 PC의 사용자 폴더(Electron userData) 안 localStorage에 남는다. 윈도우: `%APPDATA%\Dungeon Restaurant`, 리눅스: `~/.config/Dungeon Restaurant`.
- F11 또는 Alt+Enter로 전체 화면.

## 3. SteamPipe 업로드

1. **[준비됨]** `steam/app_build.vdf`, `steam/depot_build_windows.vdf`, `steam/depot_build_linux.vdf`. App ID와 Depot ID 자리에 `1000000`, `1000001`, `1000002`가 들어 있다.
2. **[호규]** Steamworks에서 받은 실제 번호로 바꾸기.
3. **[호규]** SteamCMD 설치와 빌드 전용 Steam 계정 만들기 (Steamworks 사용자 권한에서 "Edit App Metadata", "Publish App Changes To Steam"만 주는 것을 권장).
4. 업로드:
   ```
   npm run desktop:pack
   steamcmd +login <빌드 계정> +run_app_build "<저장소 경로>/steam/app_build.vdf" +quit
   ```
   첫 로그인 때 Steam Guard 코드는 호규가 직접 입력한다.
5. **[호규]** Steamworks의 SteamPipe > Builds에서 올라온 빌드를 default 브랜치에 연결 (`SetLive`는 일부러 비워 둠).
6. **[호규]** 실행 옵션 설정 (Installation > General):
   - Windows: 실행 파일 `DungeonRestaurant.exe`, OS Windows, 64-bit.
   - Linux/SteamOS: 실행 파일 `dungeon-restaurant`, 인자 `--no-sandbox`. Steam이 설치한 폴더에서는 Chromium의 `chrome-sandbox`에 root 권한이 없어서 이 인자가 없으면 실행이 멈출 수 있다. **[남음]** 실제 Steam 클라이언트로 리눅스 실행 확인.

## 4. 스토어 페이지

1. **[준비됨]** 문구 초안: `store/store-page.md` (한국어·영어, 짧은 설명, 소개, 특징, 태그, 시스템 요구 사항).
2. **[준비됨]** 캡슐 이미지 8종: `store/capsules/`. 크기와 Steamworks 항목은 `store/store-page.md` 끝의 표에 있다.
3. **[남음]** 스크린샷 5장 이상 (1920x1080). 화면 배치를 1080p에 맞게 고친 뒤 찍는다.
4. **[남음]** 트레일러 (선택이지만 강하게 권장). 30~60초, 첫 5초 안에 영업 장면.
5. **[호규]** 가격 정하기. 비슷한 소규모 경영 게임은 대개 5~15달러대다. 한국 가격은 Steam 권장 환율표를 쓰거나 직접 지정.
6. **[호규]** "Coming Soon" 페이지 공개와 위시리스트 받기 시작. 출시 전 최소 몇 주는 공개해 두는 것이 좋다.
7. **[호규]** 스토어 페이지 심사 제출, 빌드 심사 제출. 심사는 보통 며칠 걸린다.

### 연령 등급 설문 (스토어 설정의 콘텐츠 설문)

호규가 답하되, 현재 게임 기준 답은 다음과 같다:
- 폭력: 없음 (몬스터는 손님이고 싸움 장면 없음)
- 성적 콘텐츠, 노출: 없음
- 약물·술: 없음 (메뉴에 술 없음. 술을 추가하면 다시 답한다)
- 도박, 실제 돈 거래, 루트박스: 없음 (강화 카드는 게임 안 화폐로도 사지 않는 무료 선택지)
- 사용자 간 소통, 사용자 제작 콘텐츠: 없음
- 개인정보 수집: 없음 (저장은 PC 안에만 남고 서버로 보내지 않음)

한국 판매에 필요한 등급 분류 절차는 진행 시점에 Steamworks 안내와 게임물관리위원회 안내로 확인한다. **[호규]**

## 5. Steam 기능 연동 (출시 전 권장, 아직 안 함)

- **[남음]** steamworks.js(Electron용 Steamworks SDK 바인딩)로 연동:
  - 실행 확인 (`SteamAPI_Init`), 오버레이, 업적, 클라우드 저장.
  - Steamworks SDK는 호규 계정으로 받아야 하므로, 가입 뒤 진행.
  - 연동 전에도 게임은 Steam에서 그대로 실행된다.
- **[남음]** Steam Cloud: 저장이 localStorage라서, 연동 시 저장 슬롯 3개를 파일로 내보내 Steam Cloud 폴더(Auto-Cloud)와 맞추는 작업이 필요하다.
- 업적 아이디어 (연동 때 Steamworks에 등록):
  1. 첫 손님 — 첫 요리를 내보낸다
  2. 완벽한 불 — 타이밍 조리를 정확 판정으로 끝낸다
  3. 점심 러시 생존 — 러시 동안 손님을 한 명도 놓치지 않는다
  4. 빚 절반 — 빚을 절반 이하로 줄인다
  5. 마지막 화로 — 14일 안에 빚을 모두 갚고 승리한다
  6. 단골 장부 — 같은 날 손님 6종을 모두 대접한다
  7. 최고급 식재료 — 최고 등급 재료로만 하루 영업을 마친다
  8. 시설 완비 — 시설 업그레이드를 모두 산다
  9. 도전 단계 1~5 — 각 도전 단계에서 승리한다 (5개)
  10. 파산 직전 — 연체를 갚고 그날 승리까지 이어 간다

## 6. Steam Deck

- 리눅스 빌드가 SteamOS에서 그대로 돈다. 1280x800 창 크기가 기본값이라 Deck 화면 크기와 같다.
- **[남음]** 게임패드 조작: 지금은 키보드·마우스만 된다. Deck 검증(Verified)을 받으려면 컨트롤러로 모든 메뉴를 조작할 수 있어야 하고, 글자가 1280x800에서 충분히 커야 한다. Steam Input 기본 설정(키보드 매핑)으로 "Playable"은 노려 볼 수 있다.
- **[남음]** Deck에서 텍스트 입력이 필요한 곳(수량 칸)은 화면 키보드가 뜨는지 확인.

## 7. 출시 직전 확인

- [ ] `npm run validate` 전체 통과
- [ ] `npm run desktop:smoke -- --qa` 통과 (리눅스 빌드: `node tools/desktop-smoke.mjs "dist/desktop/Dungeon Restaurant-linux-x64/dungeon-restaurant"`)
- [ ] 윈도우 실제 PC에서 1~14일 한 판
- [ ] 저장 슬롯 3개 저장·불러오기, 언어 전환, 조작키 변경
- [ ] 크레딧 화면에 외부 에셋·글꼴 출처 (`assets/ASSET_SOURCES.md`, Pixelify Sans OFL)
- [ ] `package.json`의 `version`을 출시 버전으로 올리고 다시 빌드
- [ ] **[호규]** 빌드를 default 브랜치에 연결하고 출시 버튼
