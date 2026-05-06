export const MAX_MESSAGE_LENGTH = 50;
export const MAX_ROOM_NAME_LENGTH = 18;
export const MAX_NICKNAME_LENGTH = 14;

const adultWords = [
  "エッチ",
  "えっち",
  "セックス",
  "sex",
  "s○x",
  "裸",
  "ヌード",
  "av",
  "アダルト",
  "下ネタ",
  "わいせつ",
  "援交",
  "パパ活",
];

const idExchangeWords = [
  "line",
  "ライン",
  "insta",
  "instagram",
  "インスタ",
  "twitter",
  "x id",
  "discord",
  "ディスコード",
  "カカオ",
  "id",
  "ＩＤ",
  "ユーザー名",
  "垢",
  "アカウント",
];

export function normalizeText(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function getBlockedReason(text: string) {
  const normalized = normalizeText(text);

  const urlPattern =
    /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|jp|co|io|me|app|dev|xyz|link|site|tokyo|info)(\/|\b))/i;
  const emailPattern = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
  const mentionPattern = /(^|\s)@[a-z0-9_.-]{3,}/i;
  const phonePattern = /0\d{1,4}[-\s]?\d{2,4}[-\s]?\d{3,4}/;
  const longHandlePattern = /[a-z0-9_.-]{11,}/i;

  if (urlPattern.test(normalized) || emailPattern.test(normalized)) {
    return "URLやメールアドレスは送信できません。";
  }

  if (adultWords.some((word) => normalized.includes(word.toLowerCase()))) {
    return "成人向け・性的なキーワードは送信できません。";
  }

  const looksLikeIdExchange =
    idExchangeWords.some((word) => normalized.includes(word.toLowerCase())) ||
    mentionPattern.test(normalized) ||
    phonePattern.test(normalized) ||
    longHandlePattern.test(normalized);

  if (looksLikeIdExchange) {
    return "ID交換につながる内容は送信できません。";
  }

  return "";
}

export function validateMessage(text: string) {
  const value = text.trim();

  if (!value) return "メッセージを入力してください。";
  if (value.length > MAX_MESSAGE_LENGTH) return "メッセージは50文字以内です。";

  return getBlockedReason(value);
}

export function validateRoomName(name: string) {
  const value = name.trim();

  if (!value) return "ルーム名を入力してください。";
  if (value.length > MAX_ROOM_NAME_LENGTH) return "ルーム名は18文字以内です。";

  const blockedReason = getBlockedReason(value);
  if (blockedReason) return "ルーム名にURL・ID・成人向けキーワードは使えません。";

  return "";
}

export function cleanNickname(nickname: string) {
  return nickname.trim().slice(0, MAX_NICKNAME_LENGTH) || "Guest";
}
