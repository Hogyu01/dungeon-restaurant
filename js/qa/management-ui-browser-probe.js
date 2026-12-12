import { freezeDeep } from "../core/result.js";
import { createRuntimeComposition } from "../app/runtime-composition.js";
import { qaSeedSeatedGuest } from "../app/one-day-scenario.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function press(root, key, options = {}) {
  root.defaultView.dispatchEvent(new root.defaultView.KeyboardEvent("keydown", { key, bubbles: true, ...options }));
}

export async function runManagementUiBrowserProbe({ root, app }) {
  const results = [];
  const check = async (id, execute) => {
    try {
      results.push({ id, status: "PASS", details: await execute() });
    } catch (error) {
      results.push({ id, status: "FAIL", error: error instanceof Error ? error.message : String(error) });
    }
  };

  await check("management-dom-sections", async () => {
    if (app.store.runtimePhase === "TITLE") {
      const transition = await createRuntimeComposition(app).transitionDayLoop({
        trigger: "NEW_CAMPAIGN_READY",
      });
      assert(transition.ok, `관리 UI QA가 PLANNING에 진입하지 못했습니다: ${transition.code}`);
    }
    const board = app.hub.zonePresentations.find((zone) => zone.semantic === "board");
    app.hub.openPanel(board);
    const headings = [...root.querySelectorAll("#panel-body .panel-section-title")].map((node) => node.textContent);
    for (const required of ["시장", "의뢰", "시설", "메뉴", "영업"]) {
      assert(headings.some((heading) => heading.includes(required)), `${required} section이 없습니다.`);
    }
    assert(root.querySelectorAll("#panel-body button").length > 0, "경영 command button이 없습니다.");
    const serviceStart = root.querySelector('[data-board-action="service-start"]');
    assert(serviceStart?.disabled, "메뉴 확정 전 영업 시작 버튼이 비활성화되지 않았습니다.");
    const marketBuy = root.querySelector('[data-board-action="market-buy"]');
    assert(marketBuy && !marketBuy.disabled, "시장 구매 버튼을 찾을 수 없습니다.");
    const cashBefore = app.store.getSnapshot().economy.cashG;
    marketBuy.click();
    await new Promise((resolve) => root.defaultView.setTimeout(resolve, 20));
    const cashAfter = app.store.getSnapshot().economy.cashG;
    assert(cashAfter < cashBefore, "시장 구매가 현금 상태에 반영되지 않았습니다.");
    const rerenderedHeadings = root.querySelectorAll("#panel-body .panel-section-title");
    assert(rerenderedHeadings.length === headings.length, "구매 뒤 게시판 section이 중복 추가됐습니다.");
    assert(root.querySelector("#panel-body .panel-action-result")?.textContent.length > 0,
      "구매 결과 안내가 표시되지 않았습니다.");
    return { headings, rerenderedHeadingCount: rerenderedHeadings.length, cashBefore, cashAfter };
  });

  await check("board-purchase-menu-service-flow", async () => {
    const marketRows = [...root.querySelectorAll("#panel-body .panel-list li")];
    const saltRow = marketRows.find((row) => row.textContent.includes("소금 수정") && row.textContent.includes("품질"));
    const saltBuy = saltRow?.querySelector("button");
    assert(saltBuy && !saltBuy.disabled, "소금 수정 구매 버튼을 찾을 수 없습니다.");
    saltBuy.click();
    await new Promise((resolve) => root.defaultView.setTimeout(resolve, 20));

    const recipeRows = [...root.querySelectorAll("#panel-body .panel-list li")];
    const slimeRecipeRow = recipeRows.find((row) => row.textContent.includes("슬라임 젤리 화채"));
    const mushroomRecipeRow = recipeRows.find((row) => row.textContent.includes("광부의 수정 버섯볶음"));
    assert(slimeRecipeRow && mushroomRecipeRow, "메뉴 Recipe 행을 찾을 수 없습니다.");
    slimeRecipeRow.querySelector('input[type="checkbox"]').checked = false;
    mushroomRecipeRow.querySelector('input[type="checkbox"]').checked = true;
    mushroomRecipeRow.querySelector('input[type="number"]').value = "1";

    const confirmMenu = root.querySelector('[data-board-action="menu-confirm"]');
    assert(confirmMenu && !confirmMenu.disabled, "메뉴 확정 버튼이 활성화되지 않았습니다.");
    confirmMenu.click();
    await new Promise((resolve) => root.defaultView.setTimeout(resolve, 40));
    const planned = app.store.getSnapshot();
    assert(typeof planned.menu.activePlanId === "string", "메뉴 확정 계획이 생성되지 않았습니다.");
    const serviceStart = root.querySelector('[data-board-action="service-start"]');
    assert(serviceStart && !serviceStart.disabled, "메뉴 확정 뒤 영업 시작 버튼이 활성화되지 않았습니다.");
    serviceStart.click();
    await new Promise((resolve) => root.defaultView.setTimeout(resolve, 40));
    assert(app.store.runtimePhase === "SERVICE", "영업 시작 뒤 SERVICE 단계에 진입하지 못했습니다.");
    assert(root.querySelector("#panel-overlay").classList.contains("hidden"), "영업 시작 뒤 게시판이 닫히지 않았습니다.");

    const board = app.hub.zonePresentations.find((zone) => zone.semantic === "board");
    app.hub.openPanel(board);
    return { activePlanId: planned.menu.activePlanId, phase: app.store.runtimePhase };
  });

  await check("service-order-cook-serve-ui-flow", async () => {
    app.hub.closePanel({ returnFocus: false });
    const guest = qaSeedSeatedGuest(app);
    app.hub.render();
    const target = app.hub.guestOrderTargets.find((candidate) => candidate.entityId === guest.entityId);
    assert(target, `앉은 손님이 주문 상호작용 대상으로 등록되지 않았습니다. ` +
      `seat=${guest.seatId}, guests=${app.store.getSnapshot().service.guests.map((item) => `${item.state}:${item.seatId}`).join(",")}, ` +
      `mapSeats=${app.hub.mapDefinition.navigation.seatPoints.length}`);
    app.hub.setPlayerPosition(target.worldMilliPx.x / 1_000, target.worldMilliPx.y / 1_000);
    const route = app.hub.routeInteractionAction({ inputSource: "QA" });
    assert(route.command?.type === "direct-service.interact-guest-order", "손님 주문 상호작용이 라우팅되지 않았습니다.");
    await new Promise((resolve) => root.defaultView.setTimeout(resolve, 40));
    const order = app.store.getSnapshot().service.orders.find((candidate) => candidate.guestId === guest.guestId);
    assert(order?.state === "ACTIVE", "손님 상호작용으로 활성 주문이 생성되지 않았습니다.");

    const stove = app.hub.zonePresentations.find((zone) => zone.semantic === "stove");
    app.hub.openPanel(stove);
    const cookStart = root.querySelector(`[data-service-action="cook-start"][data-order-id="${order.orderId}"]`);
    assert(cookStart, "주문별 조리 시작 버튼이 없습니다.");
    cookStart.click();
    await new Promise((resolve) => root.defaultView.setTimeout(resolve, 30));
    const timing = app.store.getSnapshot().service.timingCook;
    assert(timing?.state === "RUNNING_ESCROW", "조리 타이밍 상태가 시작되지 않았습니다.");
    await app.simulationLoop.fastForwardTo(timing.targetAtMs);
    const cookComplete = root.querySelector('[data-service-action="cook-complete"]');
    assert(cookComplete, "실시간 조리 완료 버튼이 없습니다.");
    cookComplete.click();
    await new Promise((resolve) => root.defaultView.setTimeout(resolve, 30));
    assert(app.store.getSnapshot().service.carriedDishId, "조리 완료 뒤 완성 요리를 들지 못했습니다.");

    app.hub.closePanel({ returnFocus: false });
    const counter = app.hub.zonePresentations.find((zone) => zone.semantic === "counter");
    app.hub.openPanel(counter);
    const serve = root.querySelector(`[data-service-action="serve-order"][data-order-id="${order.orderId}"]`);
    assert(serve, "주문별 서빙 버튼이 없습니다.");
    serve.click();
    await new Promise((resolve) => root.defaultView.setTimeout(resolve, 40));
    const sold = app.store.getSnapshot().service.orders.find((candidate) => candidate.orderId === order.orderId);
    assert(sold?.state === "COMPLETED", "카운터 서빙으로 주문이 완료되지 않았습니다.");
    app.hub.closePanel({ returnFocus: false });
    const board = app.hub.zonePresentations.find((zone) => zone.semantic === "board");
    app.hub.openPanel(board);
    return { guestId: guest.guestId, orderId: order.orderId, orderState: sold.state };
  });

  await check("panel-focus-loop-and-canvas-return", () => {
    const close = root.querySelector("#btn-panel-close");
    close.focus();
    press(root, "Tab");
    assert(root.querySelector("#panel-overlay").contains(root.activeElement), "Tab focus가 panel 밖으로 나갔습니다.");
    press(root, "Escape");
    assert(root.activeElement === app.scene.canvas, "Escape 뒤 canvas로 focus가 돌아오지 않았습니다.");
    // 설비 옆에 붙는 작업 설비 창도 같은 focus loop와 Escape를 지키고, 닫으면 배치 흔적을 남기지 않는다.
    const storage = app.hub.zonePresentations.find((zone) => zone.semantic === "storage");
    app.hub.openPanel(storage);
    const overlay = root.querySelector("#panel-overlay");
    const anchorSide = overlay.dataset.anchorSide ?? null;
    press(root, "Tab");
    assert(overlay.contains(root.activeElement), "설비 창에서 Tab focus가 panel 밖으로 나갔습니다.");
    press(root, "Escape");
    assert(overlay.classList.contains("hidden"), "Escape로 설비 창이 닫히지 않았습니다.");
    assert(root.activeElement === app.scene.canvas, "설비 창 Escape 뒤 canvas로 focus가 돌아오지 않았습니다.");
    assert(!overlay.classList.contains("panel-overlay--anchored") && !overlay.querySelector(".panel").style.left,
      "설비 창을 닫은 뒤에도 배치 style이 남았습니다.");
    return { returnedToCanvas: true, stationAnchorSide: anchorSide };
  });

  await check("settings-controls-focus-and-persistence", () => {
    const opener = root.querySelector("#btn-settings");
    opener.click();
    const overlay = root.querySelector("#settings-overlay");
    assert(!overlay.classList.contains("hidden"), "settings가 열리지 않았습니다.");
    const slider = root.querySelector("#audio-sfx-volume");
    slider.value = "37";
    slider.dispatchEvent(new root.defaultView.Event("input", { bubbles: true }));
    assert(app.audioSystem.getBusSettings("sfx").volume === 37, "settings가 AudioSystem에 반영되지 않았습니다.");
    press(root, "Escape");
    assert(root.activeElement === opener, "settings Escape 뒤 opener로 focus가 돌아오지 않았습니다.");
    return { sfxVolume: 37 };
  });

  await check("viewport-no-horizontal-scroll-and-credits-available", () => {
    assert(root.documentElement.scrollWidth <= root.defaultView.innerWidth, "가로 page scroll이 발생했습니다.");
    const credits = root.querySelector("#btn-credits");
    assert(credits && !credits.disabled, "Credits가 항상 접근 가능하지 않습니다.");
    return { scrollWidth: root.documentElement.scrollWidth, viewportWidth: root.defaultView.innerWidth };
  });

  await check("challenge-result-picker-and-hud", async () => {
    // 저장소는 건드리지 않는다: 진행 기록은 메모리에서만 바꿨다가 되돌린다.
    const savedProgress = app.challengeProgress;
    const savedLevel = app.challengeLevel;
    try {
      app.campaignResultOverlay.open({ type: "VICTORY", cashG: 512, debtG: 0, reputation: 74, arrearsG: 0,
        terminalOperatingProfitG: 90, day: 14 }, { level: 0, nextLevel: 1, nextRule: "시작 빚 +400G", newlyUnlocked: 1 });
      const next = root.querySelector("#btn-campaign-result-next");
      const note = root.querySelector("#campaign-result-challenge");
      assert(next && !next.classList.contains("hidden") && next.textContent === "도전 1단계 시작", "다음 단계 버튼이 안 보입니다.");
      assert(note && !note.classList.contains("hidden") && note.textContent.includes("시작 빚 +400G"), "다음 규칙 안내가 없습니다.");
      assert(root.activeElement === next, "결과 창이 다음 단계 버튼에 focus를 주지 않았습니다.");
      app.campaignResultOverlay.close();
      app.campaignResultOverlay.open({ type: "GOAL_NOT_MET", cashG: 40, debtG: 300, reputation: 60, arrearsG: 0,
        terminalOperatingProfitG: -10, day: 14 }, { level: 2, nextLevel: null, nextRule: null, newlyUnlocked: null });
      assert(next.classList.contains("hidden") && note.classList.contains("hidden"), "져도 다음 단계가 보입니다.");
      assert(root.querySelector("#campaign-result-title").textContent.startsWith("도전 2단계"), "결과 제목에 단계가 없습니다.");
      assert(root.querySelector("#btn-campaign-result-new").textContent === "이 단계 다시", "다시 버튼 문구가 다릅니다.");
      app.campaignResultOverlay.close();

      app.challengeProgress = { ...savedProgress, activeLevel: 1, highestCleared: 1, best: { 0: { clears: 1 }, 1: { clears: 1 } } };
      app.renderChallengePicker();
      const picker = root.querySelector("#challenge-picker");
      const select = root.querySelector("#challenge-level-select");
      assert(!picker.classList.contains("hidden"), "깬 기록이 있는데 단계 선택이 안 보입니다.");
      assert(select.options.length === 3 && select.value === "2", `선택지 ${select.options.length}개, 기본 ${select.value}`);
      assert(root.querySelector("#challenge-level-rules").textContent.includes("까다로운 손님"), "2단계 규칙 문구가 없습니다.");
      assert(app.selectedChallengeLevel() === 2, "새 게임 단계가 선택값과 다릅니다.");

      app.challengeLevel = 3;
      // QA 경로에서는 프레임 루프가 멈춰 있을 수 있어 한 번 직접 그린다.
      app.hub.render();
      const hudDay = root.querySelector("#hud-day").textContent;
      assert(hudDay.endsWith("· 도전 3"), `HUD 날짜가 "${hudDay}"입니다.`);
      return { hudDay, options: select.options.length };
    } finally {
      app.campaignResultOverlay.close();
      app.challengeProgress = savedProgress;
      app.challengeLevel = savedLevel;
      app.renderChallengePicker();
      app.hub.render();
    }
  });

  const passed = results.filter((result) => result.status === "PASS").length;
  const report = freezeDeep({ status: passed === results.length ? "PASS" : "FAIL", passed, total: results.length, results });
  root.body.dataset.managementUiQa = report.status.toLowerCase();
  root.body.dataset.managementUiQaPassed = String(report.passed);
  root.body.dataset.managementUiQaTotal = String(report.total);
  root.body.dataset.managementUiQaFailures = results
    .filter((result) => result.status === "FAIL")
    .map((result) => `${result.id}:${result.error}`)
    .join("|");
  // 다른 QA 경로처럼 화면에도 결과를 남긴다(데이터 속성만으로는 사람이 확인하기 어렵다).
  root.querySelector("#management-ui-qa-report")?.remove();
  const section = root.createElement("section");
  section.id = "management-ui-qa-report";
  section.className = `qa-report qa-report--${report.status.toLowerCase()}`;
  section.setAttribute("aria-live", "polite");
  section.textContent = `Management UI: ${report.status} ${report.passed}/${report.total}` +
    results.filter((result) => result.status === "FAIL").map((result) => ` · ${result.id}: ${result.error}`).join("");
  root.body.append(section);
  return report;
}
