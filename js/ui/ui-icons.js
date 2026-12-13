/**
 * 화면 글자를 한눈에 읽히게 하는 작은 도구들: 돈 표시, 아이콘 경로, 효과 칩.
 *
 * 픽셀 글꼴(Pixelify Sans)은 G를 6처럼 그려서 "2800G"가 "28006"으로 읽혔다. 돈은 숫자 뒤에
 * 동전 아이콘을 붙여 보여 준다. 글자 "G"는 그대로 DOM에 남겨(투명) 복사·스크린리더·QA 검사가
 * 예전과 같은 문자열("412G")을 읽게 한다.
 */
import { t } from "./i18n.js";

export const GOLD_ICON_PATH = "assets/icons/hud/hud-gold.png";
export const REPUTATION_ICON_PATH = "assets/icons/hud/hud-reputation.png";
export const TIMER_ICON_PATH = "assets/icons/hud/hud-timer.png";

const ICON_DIR = "assets/ui-icons";

/** 카드·유물 그림. tools/draw-ui-icons.py가 그린다. */
export const CARD_ICON_PATH = Object.freeze({
  "card.signboard": `${ICON_DIR}/card-signboard.png`,
  "card.warm_tea": `${ICON_DIR}/card-warm-tea.png`,
  "card.seasoned_pan": `${ICON_DIR}/card-seasoned-pan.png`,
  "card.regular_menu": `${ICON_DIR}/card-regular-menu.png`,
  "card.chef_pride": `${ICON_DIR}/card-chef-pride.png`,
  "card.greeter": `${ICON_DIR}/card-greeter.png`,
  "card.lantern_row": `${ICON_DIR}/card-lantern-row.png`,
  "card.prep_board": `${ICON_DIR}/card-prep-board.png`,
  "card.spice_pouch": `${ICON_DIR}/card-spice-pouch.png`,
  "card.tally_sticks": `${ICON_DIR}/card-tally-sticks.png`,
  "card.bulk_order": `${ICON_DIR}/card-bulk-order.png`,
  "card.daily_special": `${ICON_DIR}/card-daily-special.png`,
  "relic.brass_bell": `${ICON_DIR}/relic-brass-bell.png`,
  "relic.spice_rack": `${ICON_DIR}/relic-spice-rack.png`,
  "relic.price_board": `${ICON_DIR}/relic-price-board.png`,
  "relic.hourglass": `${ICON_DIR}/relic-hourglass.png`,
  "relic.lucky_coin": `${ICON_DIR}/relic-lucky-coin.png`,
  "relic.tavern_songbook": `${ICON_DIR}/relic-tavern-songbook.png`,
  "relic.golden_ladle": `${ICON_DIR}/relic-golden-ladle.png`,
  "relic.kings_ledger": `${ICON_DIR}/relic-kings-ledger.png`,
  "relic.adventurer_banner": `${ICON_DIR}/relic-adventurer-banner.png`,
  "relic.dragon_ember": `${ICON_DIR}/relic-dragon-ember.png`,
  "relic.festival_lanterns": `${ICON_DIR}/relic-festival-lanterns.png`,
  "relic.wide_awning": `${ICON_DIR}/relic-wide-awning.png`,
  "relic.gossip_jar": `${ICON_DIR}/relic-gossip-jar.png`,
  "relic.regulars_board": `${ICON_DIR}/relic-regulars-board.png`,
  "relic.early_kettle": `${ICON_DIR}/relic-early-kettle.png`,
  "relic.mimic_chest": `${ICON_DIR}/relic-mimic-chest.png`,
  "relic.honey_crock": `${ICON_DIR}/relic-honey-crock.png`,
  "relic.pepper_mill": `${ICON_DIR}/relic-pepper-mill.png`,
  "relic.brine_barrel": `${ICON_DIR}/relic-brine-barrel.png`,
  "relic.ferment_jar": `${ICON_DIR}/relic-ferment-jar.png`,
  "relic.copper_pots": `${ICON_DIR}/relic-copper-pots.png`,
  "relic.gilded_cloche": `${ICON_DIR}/relic-gilded-cloche.png`,
  "relic.demon_cleaver": `${ICON_DIR}/relic-demon-cleaver.png`,
  "relic.moneylender_seal": `${ICON_DIR}/relic-moneylender-seal.png`,
  "relic.paid_stamp": `${ICON_DIR}/relic-paid-stamp.png`,
  "relic.abacus": `${ICON_DIR}/relic-abacus.png`,
  "relic.haggler_scales": `${ICON_DIR}/relic-haggler-scales.png`,
  "relic.tasting_menu": `${ICON_DIR}/relic-tasting-menu.png`,
  "relic.bottomless_pot": `${ICON_DIR}/relic-bottomless-pot.png`,
  "relic.mercenary_tab": `${ICON_DIR}/relic-mercenary-tab.png`,
  "relic.harvest_charm": `${ICON_DIR}/relic-harvest-charm.png`,
  // 3차 카드·유물: r11에서 자기 그림을 새로 그렸다(tools/draw-ui-icons.py).
  "card.quiet_corner": `${ICON_DIR}/card-quiet-corner.png`,
  "card.rope_line": `${ICON_DIR}/card-rope-line.png`,
  "card.mise_en_place": `${ICON_DIR}/card-mise-en-place.png`,
  "card.forager_basket": `${ICON_DIR}/card-forager-basket.png`,
  "card.goodwill_jar": `${ICON_DIR}/card-goodwill-jar.png`,
  "card.night_ledger": `${ICON_DIR}/card-night-ledger.png`,
  "card.signed_contract": `${ICON_DIR}/card-signed-contract.png`,
  "relic.hall_crest": `${ICON_DIR}/relic-hall-crest.png`,
  "relic.kitchen_crest": `${ICON_DIR}/relic-kitchen-crest.png`,
  "relic.ledger_crest": `${ICON_DIR}/relic-ledger-crest.png`,
  "relic.neighbor_pot": `${ICON_DIR}/relic-neighbor-pot.png`,
  "relic.guild_charter": `${ICON_DIR}/relic-guild-charter.png`,
  "relic.trophy_wall": `${ICON_DIR}/relic-trophy-wall.png`,
  "relic.debtors_gambit": `${ICON_DIR}/relic-debtors-gambit.png`,
  "relic.ember_hearth": `${ICON_DIR}/relic-ember-hearth.png`,
});

export const TAG_ICON_PATH = Object.freeze({
  hall: `${ICON_DIR}/tag-hall.png`,
  kitchen: `${ICON_DIR}/tag-kitchen.png`,
  ledger: `${ICON_DIR}/tag-ledger.png`,
});

export const INCIDENT_ICON_PATH = Object.freeze({
  "incident.wandering_merchant": `${ICON_DIR}/incident-wandering-merchant.png`,
  "incident.alley_festival": `${ICON_DIR}/incident-alley-festival.png`,
  "incident.monster_raid": `${ICON_DIR}/incident-monster-raid.png`,
  "incident.health_inspector": `${ICON_DIR}/incident-health-inspector.png`,
  "incident.ingredient_shortage": `${ICON_DIR}/incident-ingredient-shortage.png`,
  "incident.wandering_bard": `${ICON_DIR}/incident-wandering-bard.png`,
  "incident.guild_gourmet": `${ICON_DIR}/incident-guild-gourmet.png`,
  "incident.heavy_rain": `${ICON_DIR}/incident-heavy-rain.png`,
  "incident.apprentice_cook": `${ICON_DIR}/incident-apprentice-cook.png`,
  "incident.rival_opening": `${ICON_DIR}/incident-rival-opening.png`,
  "incident.traveling_smith": `${ICON_DIR}/incident-traveling-smith.png`,
  "incident.lost_apprentice": `${ICON_DIR}/incident-lost-apprentice.png`,
  "incident.cellar_flood": `${ICON_DIR}/incident-cellar-flood.png`,
  "incident.noble_banquet": `${ICON_DIR}/incident-noble-banquet.png`,
  "incident.spice_caravan": `${ICON_DIR}/incident-spice-caravan.png`,
  "incident.guild_tax": `${ICON_DIR}/incident-guild-tax.png`,
  "incident.fortune_teller": `${ICON_DIR}/incident-fortune-teller.png`,
  "incident.stray_kittens": `${ICON_DIR}/incident-stray-kittens.png`,
  "incident.ghost_patron": `${ICON_DIR}/incident-ghost-patron.png`,
  "incident.cooking_contest": `${ICON_DIR}/incident-cooking-contest.png`,
  // 3차 사건: r11에서 자기 그림을 새로 그렸다(tools/draw-ui-icons.py).
  "incident.knight_order": `${ICON_DIR}/incident-knight-order.png`,
  "incident.old_recipe_book": `${ICON_DIR}/incident-old-recipe-book.png`,
  "incident.night_market": `${ICON_DIR}/incident-night-market.png`,
  "incident.rival_challenge": `${ICON_DIR}/incident-rival-challenge.png`,
  "incident.moneylender_offer": `${ICON_DIR}/incident-moneylender-offer.png`,
  "incident.neighbor_feast": `${ICON_DIR}/incident-neighbor-feast.png`,
  "incident.frost_morning": `${ICON_DIR}/incident-frost-morning.png`,
  "incident.dragon_sighting": `${ICON_DIR}/incident-dragon-sighting.png`,
  "incident.cursed_cauldron": `${ICON_DIR}/incident-cursed-cauldron.png`,
  "incident.mushroom_rain": `${ICON_DIR}/incident-mushroom-rain.png`,
});

export const EFFECT_ICON_PATH = Object.freeze({
  guests: `${ICON_DIR}/fx-guests.png`,
  patience: TIMER_ICON_PATH,
  quality: `${ICON_DIR}/fx-quality.png`,
  price: GOLD_ICON_PATH,
  reputation: REPUTATION_ICON_PATH,
  timing: `${ICON_DIR}/fx-timing.png`,
  variety: `${ICON_DIR}/fx-variety.png`,
  rare: `${ICON_DIR}/fx-rare.png`,
  arrival: `${ICON_DIR}/fx-arrival.png`,
  market: `${ICON_DIR}/fx-market.png`,
});

// ── r12 이번 철: 재료 그림(재료 하나가 주인공인 철은 그 재료의 그림을 쓴다) ──
/** 재료 그림. 시장·보관고·메뉴 줄과 이번 철 표시가 같은 그림을 쓴다. */
export const INGREDIENT_ICON_PATH = Object.freeze({
  "ingredient.slime_gel": "assets/generated/ingredients/slime-gel.png",
  "ingredient.cave_mushroom": "assets/generated/ingredients/cave-mushroom.png",
  "ingredient.glow_herb": "assets/generated/ingredients/glow-herb.png",
  "ingredient.ember_pepper": "assets/generated/ingredients/ember-pepper.png",
  "ingredient.moonroot": "assets/generated/ingredients/moonroot.png",
  "ingredient.crystal_salt": "assets/generated/ingredients/crystal-salt.png",
  "ingredient.stonegrain": "assets/generated/ingredients/stonegrain.png",
  "ingredient.griffin_egg": "assets/generated/ingredients/fire-lizard-meat.png",
  "ingredient.mimic_bean": "assets/generated/ingredients/acid-berry.png",
  "ingredient.moss_cheese": "assets/generated/ingredients/frost-boar-meat.png",
});

/** 이번 철의 그림: 그 철의 주인공 재료 그림. 철마다 재료가 달라 두 철이 같은 그림을 쓰지 않는다. */
export function seasonIconPath(season) {
  return season ? INGREDIENT_ICON_PATH[season.ingredientId] ?? null : null;
}
// ── r12 이번 철 끝 ──

export const RARITY_LABEL = Object.freeze({ common: t("일반"), rare: t("희귀"), legendary: t("전설") });
export const TAG_LABEL = Object.freeze({ hall: t("홀"), kitchen: t("주방"), ledger: t("장부") });

// "412G", "+12G", "-30G". 뒤에 영문자가 바로 이어지면(예: "GOLD") 돈이 아니다.
const MONEY_PATTERN = /([+\-−]?\d[\d,]*)G(?![A-Za-z])/g;

/** 숫자 + 동전 하나. textContent는 "412G" 그대로다. */
export function goldNode(doc, amount, { className = "" } = {}) {
  const wrap = doc.createElement("span");
  wrap.className = className ? `gold ${className}` : "gold";
  const number = doc.createElement("span");
  number.className = "gold-num";
  number.textContent = String(amount);
  const unit = doc.createElement("span");
  unit.className = "gold-unit";
  unit.textContent = "G";
  wrap.append(number, unit);
  return wrap;
}

/** 문장 속 돈("현금 412G")만 동전 표시로 바꿔 parent 뒤에 붙인다. */
export function appendMoneyText(doc, parent, text) {
  const source = String(text);
  let last = 0;
  for (const match of source.matchAll(MONEY_PATTERN)) {
    if (match.index > last) parent.append(doc.createTextNode(source.slice(last, match.index)));
    parent.append(goldNode(doc, match[1]));
    last = match.index + match[0].length;
  }
  if (last < source.length) parent.append(doc.createTextNode(source.slice(last)));
  return parent;
}

/** element.textContent = text 대신 쓴다. 같은 글이면 다시 그리지 않는다. */
export function setMoneyText(element, text) {
  if (!element) return;
  const value = String(text);
  if (element.dataset.moneyText === value && element.textContent === value) return;
  element.textContent = "";
  appendMoneyText(element.ownerDocument, element, value);
  element.dataset.moneyText = value;
}

/** 보물 상자가 열리는 순간의 그림(닫힌 상자는 map-icons.png 9번 칸). */
export const REWARD_CHEST_OPEN_PATH = `${ICON_DIR}/reward-chest-open.png`;

export function iconImage(doc, src, { className = "ui-icon", alt = "" } = {}) {
  const img = doc.createElement("img");
  img.className = className;
  img.src = src;
  img.alt = alt;
  img.decoding = "async";
  return img;
}

/**
 * 아이콘 + 글자 칩. tone: "good" | "bad" | "neutral" | "info".
 * text는 돈 표시를 거친다.
 */
export function chip(doc, { icon = null, text, tone = "neutral", title = null, className = "" }) {
  const node = doc.createElement("span");
  node.className = `fx-chip fx-chip--${tone}${className ? ` ${className}` : ""}`;
  if (icon) node.append(iconImage(doc, icon, { className: "fx-chip-icon" }));
  const label = doc.createElement("span");
  label.className = "fx-chip-text";
  appendMoneyText(doc, label, text);
  node.append(label);
  if (title) node.title = title;
  return node;
}

const signed = (value) => (value > 0 ? `+${value}` : `${value}`);
const secondsText = (ms) => {
  const seconds = ms / 1000;
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(seconds * 10 % 1 === 0 ? 1 : 2);
};
const percentFromBp = (bp) => {
  const value = bp / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

/**
 * 사건·카드 효과(roguelite effects 객체)를 칩 목록으로. 좋으면 초록, 나쁘면 빨강.
 * 반환: [{ icon, text, tone }]
 */
export function effectChipSpecs(effects = {}, { reputationDelta = 0 } = {}) {
  const specs = [];
  const tone = (value) => (value > 0 ? "good" : value < 0 ? "bad" : "neutral");
  if (reputationDelta) specs.push({ icon: EFFECT_ICON_PATH.reputation, text: t("평판 {0}", signed(reputationDelta)), tone: tone(reputationDelta) });
  if (effects.guestCountBonus) specs.push({ icon: EFFECT_ICON_PATH.guests, text: t("손님 {0}", signed(effects.guestCountBonus)), tone: tone(effects.guestCountBonus) });
  if (effects.patienceBonusMs) {
    const seconds = secondsText(effects.patienceBonusMs);
    specs.push({ icon: EFFECT_ICON_PATH.patience, text: t("인내심 {0}초", effects.patienceBonusMs > 0 ? `+${seconds}` : seconds), tone: tone(effects.patienceBonusMs) });
  }
  if (effects.dishQualityBonus) specs.push({ icon: EFFECT_ICON_PATH.quality, text: t("품질 {0}", signed(effects.dishQualityBonus)), tone: tone(effects.dishQualityBonus) });
  if (effects.salePriceBonusBp) specs.push({ icon: EFFECT_ICON_PATH.price, text: t("판매가 {0}%", effects.salePriceBonusBp > 0 ? `+${percentFromBp(effects.salePriceBonusBp)}` : percentFromBp(effects.salePriceBonusBp)), tone: tone(effects.salePriceBonusBp) });
  if (effects.perfectCookPriceBonusBp) specs.push({ icon: EFFECT_ICON_PATH.price, text: t("완벽 조리 값 {0}%", signed(Number(percentFromBp(effects.perfectCookPriceBonusBp)))), tone: tone(effects.perfectCookPriceBonusBp) });
  if (effects.perfectCookReputationBonus) specs.push({ icon: EFFECT_ICON_PATH.reputation, text: t("완벽 조리 평판 {0}", signed(effects.perfectCookReputationBonus)), tone: tone(effects.perfectCookReputationBonus) });
  if (effects.repeatSalePriceBonusBp) specs.push({ icon: EFFECT_ICON_PATH.price, text: t("질린 요리 값 {0}%", signed(Number(percentFromBp(effects.repeatSalePriceBonusBp)))), tone: tone(effects.repeatSalePriceBonusBp) });
  if (effects.saleReputationBonus) specs.push({ icon: EFFECT_ICON_PATH.reputation, text: t("판매마다 평판 {0}", signed(effects.saleReputationBonus)), tone: tone(effects.saleReputationBonus) });
  if (effects.varietyLimitBonus) specs.push({ icon: EFFECT_ICON_PATH.variety, text: t("제값 한도 {0}", signed(effects.varietyLimitBonus)), tone: tone(effects.varietyLimitBonus) });
  if (effects.timingWindowBonusMs) {
    const seconds = secondsText(effects.timingWindowBonusMs);
    specs.push({ icon: EFFECT_ICON_PATH.timing, text: t("타이밍 {0}초", effects.timingWindowBonusMs > 0 ? `+${seconds}` : seconds), tone: tone(effects.timingWindowBonusMs) });
  }
  // 시장값은 내려갈수록 좋다.
  if (effects.marketPriceBonusBp) specs.push({ icon: EFFECT_ICON_PATH.market, text: t("재료값 {0}%", signed(Number(percentFromBp(effects.marketPriceBonusBp)))), tone: tone(-effects.marketPriceBonusBp) });
  return specs;
}

// run-upgrades.js의 효과 type → 하루 효과 필드 이름(같은 규칙을 UI에서 다시 읽기만 한다).
const CARD_EFFECT_FIELD = Object.freeze({
  GUEST_COUNT_BONUS: "guestCountBonus",
  PATIENCE_BONUS_MS: "patienceBonusMs",
  TIMING_WINDOW_BONUS_MS: "timingWindowBonusMs",
  VARIETY_LIMIT_BONUS: "varietyLimitBonus",
  PERFECT_COOK_REPUTATION_BONUS: "perfectCookReputationBonus",
  SALE_PRICE_BONUS_BP: "salePriceBonusBp",
  DISH_QUALITY_BONUS: "dishQualityBonus",
  PERFECT_COOK_PRICE_BONUS_BP: "perfectCookPriceBonusBp",
  REPEAT_SALE_PRICE_BONUS_BP: "repeatSalePriceBonusBp",
  SALE_REPUTATION_BONUS: "saleReputationBonus",
  MARKET_PRICE_BONUS_BP: "marketPriceBonusBp",
});

/** 카드 하나(effect 또는 effects 목록)를 효과 필드 객체로. */
export function cardEffectFields(card) {
  const list = Array.isArray(card?.effects) ? card.effects : card?.effect ? [card.effect] : [];
  const fields = {};
  for (const effect of list) {
    const field = CARD_EFFECT_FIELD[effect?.type];
    if (field && Number.isFinite(effect.value)) fields[field] = (fields[field] ?? 0) + effect.value;
  }
  return fields;
}

/** 성공률 칩 색: 80% 이상 초록, 60% 이상 노랑, 그 아래 빨강. */
export function successTone(percent) {
  if (percent >= 80) return "good";
  if (percent >= 60) return "warn";
  return "bad";
}
