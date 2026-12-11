# 사용 에셋 출처

- `assets/sprites/player_walk.png`: Universal LPC Spritesheet (Liberated Pixel Cup)
  - 출처: https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator
  - 라이선스: CC-BY-SA 3.0 / GPL 3.0 (dual license)

새 에셋을 추가할 때마다 이 파일에 출처와 라이선스를 기록해주세요. AI 활용 기술 문서 제출 시 그대로 옮겨 씁니다.

- `assets/art/world/*.png` (식당 바닥·벽·러그·소품·조명·주문 말풍선·타이틀 그림 28장): 이 프로젝트에서 직접 제작
  - 제작 방법: `tools/draw-world-art.mjs`가 코드로 한 픽셀씩 그린다. 외부 이미지·폰트·생성형 이미지 도구를 쓰지 않았다.
  - 라이선스: PROJECT_OWNED (팀 소유). 자세한 목록은 `assets/ASSET_SOURCES.md` 참고.
  - AI 활용 고지: 그리는 코드는 Claude(Anthropic, Claude Code)가 작성했다.
- `assets/generated/audio/*.ogg` (배경음악 5곡, 결과곡 2개, 효과음 20개): 이 프로젝트에서 직접 제작
  - 제작 방법: `tools/audio-gen/`(파이썬 numpy·scipy, ffmpeg 인코딩)가 코드로 작곡·합성한다. 녹음·외부 샘플·사운드폰트·음악 생성 모델을 쓰지 않았다.
  - 라이선스: PROJECT_OWNED (팀 소유). 자세한 목록은 `assets/ASSET_SOURCES.md` 참고.
  - AI 활용 고지: 합성 코드는 Claude(Anthropic, Claude Code)가 작성했다. 사람이 들어 보는 검수는 아직 하지 않았다.
