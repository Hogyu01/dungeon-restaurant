import { GUEST_KIND } from "../domain/guest-kinds.js";
import { t } from "./i18n.js";

/**
 * 손님 말풍선 문장과 손님 종류 이름. 화면 연출 전용이다: 게임 상태나 RNG를 건드리지 않고,
 * 어떤 문장을 고를지와 말할지 말지는 guestId 해시로 정한다(같은 판이면 늘 같은 말).
 * 문장은 모두 t()를 거치며 영어는 js/ui/locale-en.js에 있다.
 */
export const CHATTER_MOMENT = Object.freeze({
  ARRIVE: "arrive",
  WAIT_LONG: "waitLong",
  GREAT: "great",
  ANGRY: "angry",
});

/** 기다림이 이 비율 아래로 떨어지면 "아직이야?" 말풍선을 한 번 띄운다. */
export const CHATTER_WAIT_LONG_RATIO = 0.35;

function hash32(text) {
  let h = 2166136261;
  for (const char of String(text)) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}

let cachedTable = null;
let cachedProbe = null;

// 언어를 바꾸면 t() 결과가 달라지므로, 대표 문장 하나로 캐시가 낡았는지 확인한다.
function lineTable() {
  const probe = t("냄새 좋다!");
  if (cachedTable && cachedProbe === probe) return cachedTable;
  cachedProbe = probe;
  cachedTable = Object.freeze({
    [GUEST_KIND.NORMAL]: {
      arrive: [t("냄새 좋다!"), t("자리 있어요?"), t("배고파…")],
      waitLong: [t("아직인가…"), t("배고파 죽겠네")],
      great: [t("맛있다!"), t("또 올게요!")],
      angry: [t("너무 늦잖아!"), t("다신 안 와!")],
    },
    [GUEST_KIND.HURRIED]: {
      arrive: [t("빨리 되는 걸로!"), t("던전 들어가야 해요!")],
      waitLong: [t("시간 없어요!"), t("늦겠다…")],
      great: [t("빠르다! 최고!"), t("팁 놓고 갈게요!")],
      angry: [t("늦어서 그냥 갈게요!")],
    },
    [GUEST_KIND.REGULAR]: {
      arrive: [t("주인장, 나 왔어!"), t("늘 먹던 걸로!")],
      waitLong: [t("오늘은 좀 늦네?")],
      great: [t("역시 이 맛이야!")],
      angry: [t("실망이야, 주인장…")],
    },
    [GUEST_KIND.CRITIC]: {
      arrive: [t("어디 한번 볼까."), t("기대해 보죠.")],
      waitLong: [t("서비스가 느리군.")],
      great: [t("훌륭하군. 적어 두지."), t("별 하나 더 주지.")],
      angry: [t("평점은 기대 마시오.")],
    },
    [GUEST_KIND.PARTY]: {
      arrive: [t("둘이요!"), t("같이 앉자!")],
      waitLong: [t("우리 거 언제 나와?")],
      great: [t("나눠 먹자!"), t("이 집 괜찮다!")],
      angry: [t("다른 데 가자.")],
    },
  });
  return cachedTable;
}

/**
 * 이 손님이 이 순간에 말을 할지. 시끄럽지 않게 평범한 손님과 일행은 절반만 말한다.
 * 화난 퇴장과 오래 기다림은 알려 줘야 하는 정보라 늘 말한다.
 */
export function guestSpeaks(kind, moment, guestId) {
  if (moment === CHATTER_MOMENT.ANGRY || moment === CHATTER_MOMENT.WAIT_LONG) return true;
  if (kind === GUEST_KIND.REGULAR || kind === GUEST_KIND.CRITIC || kind === GUEST_KIND.HURRIED) return true;
  return hash32(`${guestId}:${moment}`) % 2 === 0;
}

/**
 * 손님 한 명의 말풍선 문장 묶음. 말하지 않는 순간은 null이다.
 * favoriteName이 있으면(단골이 좋아하는 요리) 맛있다는 말에 그 요리 이름을 넣는다.
 */
export function guestChatterLines({ guestId, kind = GUEST_KIND.NORMAL, favoriteName = null }) {
  const table = lineTable()[kind] ?? lineTable()[GUEST_KIND.NORMAL];
  const lines = {};
  for (const moment of Object.values(CHATTER_MOMENT)) {
    const options = table[moment];
    lines[moment] = guestSpeaks(kind, moment, guestId) && options?.length
      ? options[hash32(`${guestId}|${moment}`) % options.length]
      : null;
  }
  lines.favoriteGreat = favoriteName ? t("역시 이 집 {0}!", favoriteName) : lines.great;
  return Object.freeze(lines);
}

/** 손님 종류의 짧은 이름(주문 쪽지와 안내에 쓴다). 평범한 손님은 이름이 없다. */
export function guestKindLabel(kind) {
  switch (kind) {
    case GUEST_KIND.HURRIED: return t("급한 손님");
    case GUEST_KIND.REGULAR: return t("단골");
    case GUEST_KIND.CRITIC: return t("미식 평론가");
    case GUEST_KIND.PARTY: return t("일행");
    default: return null;
  }
}

/** 단골의 이름. domain의 REGULAR_CAST와 같은 id를 쓴다. */
export function regularDisplayName(regularId) {
  switch (regularId) {
    case "regular.bram": return t("브람");
    case "regular.mira": return t("미라");
    case "regular.tot": return t("토트");
    default: return null;
  }
}

/** 주문 쪽지에 쓰는 손님 이름: 단골은 이름, 그 밖의 종류는 종류 이름을 붙인다. */
export function guestTicketName(plan, archetypeName) {
  const kind = plan?.guestKind ?? GUEST_KIND.NORMAL;
  if (kind === GUEST_KIND.REGULAR) {
    const name = regularDisplayName(plan.regularId);
    if (name) return `${name} · ${guestKindLabel(kind)}`;
  }
  const label = guestKindLabel(kind);
  return label ? `${archetypeName} · ${label}` : archetypeName;
}
