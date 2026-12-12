import { DAY_LOOP_TRIGGER } from "./day-loop.js";
import { CONTRACT_STATUS } from "./contract.js";

/**
 * Task 29 — Settlement가 commit된 뒤 하루를 마무리하는 순서를 오케스트레이션한다.
 * 각 단계는 이미 등록된 real command다: SettlementSystem(Task 23)이 SETTLE_DAY를 이미
 * 끝냈다는 전제 위에서, CampaignOutcomeSystem→(terminal 아니면) DayInitializationSystem→
 * 밀린 contract resolve→DayLoopController TRANSITION 순서로 이어붙인다.
 */
export class CampaignManager {
  constructor({
    store, commandBus, campaignOutcomeSystem, dayInitializationSystem, contractSystem, dayLoopController,
    unlockPublisher = null, guestBookSystem = null,
  }) {
    if (!store || !commandBus) throw new TypeError("CampaignManager에는 store/commandBus가 필요합니다.");
    this.store = store;
    this.commandBus = commandBus;
    this.campaignOutcomeSystem = campaignOutcomeSystem;
    this.dayInitializationSystem = dayInitializationSystem;
    this.contractSystem = contractSystem;
    this.dayLoopController = dayLoopController;
    this.unlockPublisher = unlockPublisher;
    this.guestBookSystem = guestBookSystem;
  }

  /**
   * 평판이 기준을 넘으면 ReputationSystem이 pendingUnlocks에 다음 날 공개할 해금을 쌓아 두는데,
   * 이를 실제 레시피·설비로 공개하는 publish 명령을 아무도 부르지 않아 해금이 영영 열리지 않았다.
   * Planning에 들어간 직후 기한이 된 해금이 있으면 공개한다.
   */
  async publishDueUnlocks() {
    if (!this.unlockPublisher || this.store.runtimePhase !== "PLANNING") return { ok: true, published: [] };
    const snapshot = this.store.getSnapshot();
    const due = snapshot.progression.pendingUnlocks
      .filter((entry) => entry.availablePlanningDay <= snapshot.campaign.day);
    if (due.length === 0) return { ok: true, published: [] };
    const result = await this.unlockPublisher.publishForPlanning(this._commandInput({ day: snapshot.campaign.day }));
    if (!result.ok) return { ok: false, stage: "unlock-publication", result };
    return { ok: true, published: due.map((entry) => ({ kind: entry.kind, targetId: entry.targetId })) };
  }

  _commandInput(payload) {
    return {
      commandId: `campaign-manager:${this.store.revision}:${Math.random().toString(36).slice(2)}`,
      expectedRevision: this.store.revision,
      generationId: this.store.generationId,
      issuedAtSimulationMs: 0,
      payload,
    };
  }

  /** Settlement 직후 한 번 호출한다. 성공하면 TERMINAL 또는 다음 PLANNING_READY까지 이어진다. */
  async advanceAfterSettlement() {
    const sealed = await this.campaignOutcomeSystem.sealSettlementOutcome(this._commandInput({}));
    if (!sealed.ok) return { ok: false, stage: "seal-settlement-outcome", result: sealed };

    const snapshot = this.store.getSnapshot();
    const outcome = snapshot.campaign.terminalResult;
    if (outcome) {
      const transitioned = await this.dayLoopController.transition(this._commandInput({
        trigger: DAY_LOOP_TRIGGER.CAMPAIGN_TERMINAL_READY,
      }));
      if (!transitioned.ok) return { ok: false, stage: "campaign-terminal-transition", result: transitioned };
      return { ok: true, terminal: true, terminalResult: outcome };
    }

    // 다음 날 판매 기록이 지워지기 전에 손님 장부(단골이 기억하는 가장 잘 낸 요리)에 적는다.
    // 장부는 연출·작은 평판 보너스용이라 실패해도 하루 넘기기를 막지 않는다.
    if (this.guestBookSystem) await this.guestBookSystem.recordDay(this._commandInput({}));

    const initialized = await this.dayInitializationSystem.initialize(this._commandInput({}));
    if (!initialized.ok) return { ok: false, stage: "day-initialization", result: initialized };

    const advanced = await this.dayLoopController.transition(this._commandInput({
      trigger: DAY_LOOP_TRIGGER.NEXT_DAY_READY,
    }));
    if (!advanced.ok) return { ok: false, stage: "next-day-transition", result: advanced };

    // contract.resolve는 PLANNING phase에서만 허용되므로(Requirement 6 AC1) NEXT_DAY_READY로
    // Planning에 진입한 뒤에 D+1 resolution을 처리한다.
    const nextDay = this.store.getSnapshot().campaign.day;
    const pending = this.store.getSnapshot().contracts.contracts.filter(
      (contract) => contract.status === CONTRACT_STATUS.ACCEPTED_PENDING && contract.resolutionDay === nextDay,
    );
    const resolved = [];
    for (const contract of pending) {
      const result = await this.contractSystem.resolveContract(this._commandInput({
        day: nextDay,
        contractId: contract.contractId,
      }));
      resolved.push({ contractId: contract.contractId, ok: result.ok, code: result.code });
      if (!result.ok) return { ok: false, stage: "contract-resolution", result, resolved };
    }

    const unlocks = await this.publishDueUnlocks();
    if (!unlocks.ok) return { ...unlocks, resolved };

    return { ok: true, terminal: false, nextDay, resolvedContracts: resolved, publishedUnlocks: unlocks.published };
  }
}

export function createCampaignManager(dependencies) {
  return new CampaignManager(dependencies);
}
