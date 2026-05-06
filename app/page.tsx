"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

type RoomKind = "default" | "custom" | "private";

type ChatRoom = {
  id: string;
  name: string;
  kind: RoomKind;
  passphrase?: string;
  createdAt: number;
  lastActiveAt: number;
};

type ChatMessage = {
  id: string;
  roomId: string;
  author: string;
  text: string;
  createdAt: number;
};

type StoredState = {
  rooms: ChatRoom[];
  messages: ChatMessage[];
};

type PresenceMap = Record<string, Record<string, number>>;

const APP_KEY = "emoodition-state-v1";
const PRESENCE_KEY = "emoodition-presence-v1";
const SESSION_KEY = "emoodition-session-v1";
const NICKNAME_KEY = "emoodition-nickname-v1";

const MESSAGE_TTL_MS = 24 * 60 * 60 * 1000;
const PRESENCE_TTL_MS = 15 * 1000;
const MAX_MESSAGE_LENGTH = 50;
const PRIVATE_ROOM_LIMIT = 2;

const createDefaultRooms = (): ChatRoom[] => {
  const now = Date.now();

  return [
    { id: "general", name: "General", kind: "default", createdAt: now, lastActiveAt: now },
    { id: "chill", name: "Chill", kind: "default", createdAt: now, lastActiveAt: now },
    { id: "study", name: "Study", kind: "default", createdAt: now, lastActiveAt: now },
    { id: "game", name: "Game", kind: "default", createdAt: now, lastActiveAt: now },
    { id: "random", name: "Random", kind: "default", createdAt: now, lastActiveAt: now },
  ];
};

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

function makeId(prefix: string) {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function loadPresence(): PresenceMap {
  if (typeof window === "undefined") return {};

  try {
    return JSON.parse(localStorage.getItem(PRESENCE_KEY) || "{}");
  } catch {
    return {};
  }
}

function savePresence(presence: PresenceMap) {
  localStorage.setItem(PRESENCE_KEY, JSON.stringify(presence));
}

function prunePresence(presence: PresenceMap) {
  const now = Date.now();
  const next: PresenceMap = {};

  Object.entries(presence).forEach(([roomId, sessions]) => {
    const activeSessions = Object.entries(sessions).filter(([, ts]) => now - ts < PRESENCE_TTL_MS);

    if (activeSessions.length > 0) {
      next[roomId] = Object.fromEntries(activeSessions);
    }
  });

  return next;
}

function normalizeStoredState(state: StoredState): StoredState {
  const now = Date.now();
  const messages = state.messages.filter((message) => now - message.createdAt < MESSAGE_TTL_MS);

  const defaults = createDefaultRooms();
  const existingRoomIds = new Set(state.rooms.map((room) => room.id));
  const missingDefaults = defaults.filter((room) => !existingRoomIds.has(room.id));

  const rooms = [...state.rooms, ...missingDefaults].filter((room) => {
    if (room.kind === "default") return true;
    return now - room.createdAt < MESSAGE_TTL_MS;
  });

  return { rooms, messages };
}

function getInitialState(): StoredState {
  if (typeof window === "undefined") {
    return { rooms: createDefaultRooms(), messages: [] };
  }

  try {
    const raw = localStorage.getItem(APP_KEY);
    if (!raw) return { rooms: createDefaultRooms(), messages: [] };
    return normalizeStoredState(JSON.parse(raw));
  } catch {
    return { rooms: createDefaultRooms(), messages: [] };
  }
}

function getSessionId() {
  let sessionId = sessionStorage.getItem(SESSION_KEY);

  if (!sessionId) {
    sessionId = makeId("guest");
    sessionStorage.setItem(SESSION_KEY, sessionId);
  }

  return sessionId;
}

function getNickname() {
  const storedName = sessionStorage.getItem(NICKNAME_KEY);
  if (storedName) return storedName;

  const randomName = `Guest${Math.floor(1000 + Math.random() * 9000)}`;
  sessionStorage.setItem(NICKNAME_KEY, randomName);

  return randomName;
}

function isBlockedMessage(text: string) {
  const normalized = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ");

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

function timeLabel(timestamp: number) {
  return new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp);
}

export default function Home() {
  const [mounted, setMounted] = useState(false);
  const [state, setState] = useState<StoredState>({ rooms: createDefaultRooms(), messages: [] });
  const [activeRoomId, setActiveRoomId] = useState("general");
  const [nickname, setNickname] = useState("Guest");
  const [messageText, setMessageText] = useState("");
  const [roomName, setRoomName] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [makePrivate, setMakePrivate] = useState(false);
  const [enteredPassphrases, setEnteredPassphrases] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [presence, setPresence] = useState<PresenceMap>({});
  const sessionIdRef = useRef("");

  const activeRoom = state.rooms.find((room) => room.id === activeRoomId) || state.rooms[0];

  const activeMessages = useMemo(() => {
    const now = Date.now();

    return state.messages
      .filter((message) => message.roomId === activeRoom?.id)
      .filter((message) => now - message.createdAt < MESSAGE_TTL_MS)
      .sort((a, b) => a.createdAt - b.createdAt);
  }, [activeRoom?.id, state.messages]);

  const activePresenceCount = useMemo(() => {
    if (!activeRoom) return 0;
    return Object.keys(presence[activeRoom.id] || {}).length;
  }, [activeRoom, presence]);

  useEffect(() => {
    setMounted(true);
    sessionIdRef.current = getSessionId();
    setNickname(getNickname());
    setState(getInitialState());
    setPresence(prunePresence(loadPresence()));
  }, []);

  useEffect(() => {
    if (!mounted) return;
    localStorage.setItem(APP_KEY, JSON.stringify(normalizeStoredState(state)));
  }, [mounted, state]);

  useEffect(() => {
    if (!mounted || !activeRoomId || !sessionIdRef.current) return;

    const touchPresence = () => {
      const current = prunePresence(loadPresence());

      Object.keys(current).forEach((roomId) => {
        if (roomId !== activeRoomId) {
          delete current[roomId][sessionIdRef.current];

          if (Object.keys(current[roomId]).length === 0) {
            delete current[roomId];
          }
        }
      });

      current[activeRoomId] = {
        ...(current[activeRoomId] || {}),
        [sessionIdRef.current]: Date.now(),
      };

      savePresence(current);
      setPresence(current);
    };

    touchPresence();
    const timer = window.setInterval(touchPresence, 2500);

    const onStorage = () => setPresence(prunePresence(loadPresence()));
    window.addEventListener("storage", onStorage);

    const onBeforeUnload = () => {
      const current = loadPresence();

      Object.keys(current).forEach((roomId) => {
        delete current[roomId][sessionIdRef.current];

        if (Object.keys(current[roomId]).length === 0) {
          delete current[roomId];
        }
      });

      savePresence(current);
    };

    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [mounted, activeRoomId]);

  useEffect(() => {
    if (!mounted) return;

    const timer = window.setInterval(() => {
      const prunedPresence = prunePresence(loadPresence());
      savePresence(prunedPresence);
      setPresence(prunedPresence);

      setState((current) => {
        const now = Date.now();
        const messages = current.messages.filter((message) => now - message.createdAt < MESSAGE_TTL_MS);

        const rooms = current.rooms.filter((room) => {
          if (room.kind === "default") return true;

          const roomHasPresence = Object.keys(prunedPresence[room.id] || {}).length > 0;
          if (roomHasPresence) return true;

          const hasRecentMessages = messages.some((message) => message.roomId === room.id);
          if (!hasRecentMessages && now - room.lastActiveAt > 10_000) return false;

          return now - room.createdAt < MESSAGE_TTL_MS;
        });

        if (!rooms.some((room) => room.id === activeRoomId)) {
          setActiveRoomId("general");
        }

        return { rooms, messages };
      });
    }, 5000);

    return () => window.clearInterval(timer);
  }, [mounted, activeRoomId]);

  function updateNickname(value: string) {
    const cleanName = value.slice(0, 14);
    setNickname(cleanName);
    sessionStorage.setItem(NICKNAME_KEY, cleanName || "Guest");
  }

  function enterRoom(room: ChatRoom) {
    setNotice("");

    if (room.kind === "private") {
      const currentPresence = prunePresence(loadPresence());
      const existingSessions = Object.keys(currentPresence[room.id] || {});
      const alreadyInside = existingSessions.includes(sessionIdRef.current);

      if (!alreadyInside && existingSessions.length >= PRIVATE_ROOM_LIMIT) {
        setNotice("この合言葉ルームは2人までのモック制限に達しています。");
        return;
      }

      const entered = window.prompt("この部屋の合言葉を入力してください。");

      if (entered !== room.passphrase) {
        setNotice("合言葉が違います。");
        return;
      }

      setEnteredPassphrases((current) => ({ ...current, [room.id]: entered || "" }));
    }

    setActiveRoomId(room.id);
  }

  function createRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");

    const name = roomName.trim().slice(0, 18);
    const phrase = passphrase.trim();

    if (!name) {
      setNotice("ルーム名を入力してください。");
      return;
    }

    if (makePrivate && !phrase) {
      setNotice("2人部屋にする場合は合言葉を入力してください。");
      return;
    }

    if (isBlockedMessage(name)) {
      setNotice("ルーム名にURL・ID・成人向けキーワードは使えません。");
      return;
    }

    const now = Date.now();
    const room: ChatRoom = {
      id: makeId("room"),
      name,
      kind: makePrivate ? "private" : "custom",
      passphrase: makePrivate ? phrase : undefined,
      createdAt: now,
      lastActiveAt: now,
    };

    setState((current) => ({ ...current, rooms: [...current.rooms, room] }));
    setRoomName("");
    setPassphrase("");
    setMakePrivate(false);

    if (room.kind === "private") {
      setEnteredPassphrases((current) => ({ ...current, [room.id]: phrase }));
    }

    setActiveRoomId(room.id);
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");

    const text = messageText.trim();

    if (!activeRoom) return;

    if (!text) {
      setNotice("メッセージを入力してください。");
      return;
    }

    if (text.length > MAX_MESSAGE_LENGTH) {
      setNotice("メッセージは50文字以内です。");
      return;
    }

    const blockedReason = isBlockedMessage(text);

    if (blockedReason) {
      setNotice(blockedReason);
      return;
    }

    const message: ChatMessage = {
      id: makeId("msg"),
      roomId: activeRoom.id,
      author: nickname || "Guest",
      text,
      createdAt: Date.now(),
    };

    setState((current) => ({
      rooms: current.rooms.map((room) =>
        room.id === activeRoom.id ? { ...room, lastActiveAt: Date.now() } : room
      ),
      messages: [...current.messages, message],
    }));

    setMessageText("");
  }

  function leaveOrDeleteRoom() {
    if (!activeRoom || activeRoom.kind === "default") {
      setActiveRoomId("general");
      return;
    }

    const current = loadPresence();

    if (current[activeRoom.id]) {
      delete current[activeRoom.id][sessionIdRef.current];

      if (Object.keys(current[activeRoom.id]).length === 0) {
        delete current[activeRoom.id];
      }

      savePresence(current);
    }

    setState((currentState) => ({
      rooms: currentState.rooms.filter((room) => room.id !== activeRoom.id),
      messages: currentState.messages.filter((message) => message.roomId !== activeRoom.id),
    }));

    setActiveRoomId("general");
    setNotice("作成ルームを削除してGeneralに戻りました。");
  }

  if (!mounted) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#120018] text-white">
        <div className="rounded-3xl border border-white/10 bg-white/10 px-6 py-4 shadow-2xl backdrop-blur">
          eMooditionを起動中...
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen overflow-hidden bg-[#100014] text-white">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(253,29,29,0.35),transparent_28%),radial-gradient(circle_at_80%_10%,rgba(131,58,180,0.35),transparent_30%),radial-gradient(circle_at_70%_85%,rgba(252,176,69,0.28),transparent_28%)]" />

      <section className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-5 px-4 py-5 sm:px-6 lg:px-8">
        <header className="flex flex-col gap-4 rounded-[2rem] border border-white/10 bg-white/10 p-5 shadow-2xl backdrop-blur-xl md:flex-row md:items-center md:justify-between">
          <div>
            <div className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold tracking-[0.3em] text-white/70">
              NO SIGNUP MINI CHAT
            </div>
            <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">
              e
              <span className="bg-gradient-to-r from-[#833ab4] via-[#fd1d1d] to-[#fcb045] bg-clip-text text-transparent">
                Moodition
              </span>
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/70">
              24時間で消える、文字だけの簡易チャットモック。URL・ID交換・成人向けキーワードは送信前にブロックします。
            </p>
          </div>

          <label className="rounded-3xl border border-white/10 bg-black/20 p-3">
            <span className="text-xs text-white/50">ニックネーム</span>
            <input
              value={nickname}
              onChange={(event) => updateNickname(event.target.value)}
              className="mt-1 w-full rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-sm font-semibold outline-none transition focus:border-white/30"
              maxLength={14}
              placeholder="Guest"
            />
          </label>
        </header>

        <div className="grid flex-1 gap-5 lg:grid-cols-[360px_1fr]">
          <aside className="rounded-[2rem] border border-white/10 bg-white/10 p-4 shadow-2xl backdrop-blur-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">Rooms</h2>
              <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-white/60">
                {state.rooms.length} rooms
              </span>
            </div>

            <div className="space-y-2">
              {state.rooms.map((room) => {
                const count = Object.keys(presence[room.id] || {}).length;
                const isActive = room.id === activeRoom?.id;

                return (
                  <button
                    key={room.id}
                    onClick={() => enterRoom(room)}
                    className={`w-full rounded-3xl border px-4 py-3 text-left transition ${
                      isActive
                        ? "border-white/30 bg-white/20 shadow-lg"
                        : "border-white/10 bg-black/15 hover:bg-white/10"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold">{room.name}</div>
                        <div className="mt-1 text-xs text-white/50">
                          {room.kind === "default" && "既存ルーム"}
                          {room.kind === "custom" && "作成ルーム / 空になると削除"}
                          {room.kind === "private" && "合言葉つき2人部屋"}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span
                          className={`rounded-full px-2 py-1 text-[11px] font-bold ${
                            room.kind === "private"
                              ? "bg-[#833ab4]/60"
                              : room.kind === "custom"
                                ? "bg-[#fd1d1d]/50"
                                : "bg-white/10"
                          }`}
                        >
                          {room.kind === "private" ? "LOCK" : room.kind === "custom" ? "NEW" : "OPEN"}
                        </span>
                        <span className="text-[11px] text-white/50">{count} online</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <form onSubmit={createRoom} className="mt-5 rounded-3xl border border-white/10 bg-black/20 p-4">
              <h3 className="font-bold">チャットルーム作成</h3>
              <input
                value={roomName}
                onChange={(event) => setRoomName(event.target.value)}
                className="mt-3 w-full rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-sm outline-none transition placeholder:text-white/35 focus:border-white/30"
                maxLength={18}
                placeholder="例: 夜ふかし部屋"
              />

              <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-2xl bg-white/5 px-3 py-3 text-sm text-white/80">
                <input
                  type="checkbox"
                  checked={makePrivate}
                  onChange={(event) => setMakePrivate(event.target.checked)}
                  className="h-4 w-4 accent-[#fd1d1d]"
                />
                合言葉つき2人部屋にする
              </label>

              {makePrivate && (
                <input
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                  className="mt-3 w-full rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-sm outline-none transition placeholder:text-white/35 focus:border-white/30"
                  maxLength={24}
                  placeholder="合言葉"
                />
              )}

              <button className="mt-3 w-full rounded-2xl bg-gradient-to-r from-[#833ab4] via-[#fd1d1d] to-[#fcb045] px-4 py-3 text-sm font-black shadow-lg transition hover:scale-[1.01] active:scale-[0.99]">
                作成する
              </button>
            </form>
          </aside>

          <section className="flex min-h-[620px] flex-col rounded-[2rem] border border-white/10 bg-white/10 shadow-2xl backdrop-blur-xl">
            {activeRoom && (
              <div className="flex flex-col gap-3 border-b border-white/10 p-5 md:flex-row md:items-center md:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-2xl font-black">{activeRoom.name}</h2>
                    <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-white/60">
                      {activeRoom.kind === "private"
                        ? `2人部屋 / ${activePresenceCount}/${PRIVATE_ROOM_LIMIT}`
                        : `${activePresenceCount} online`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-white/50">
                    メッセージは24時間で自動非表示。画像交換はできません。
                    {activeRoom.kind === "private" && enteredPassphrases[activeRoom.id] ? " 合言葉認証済み。" : ""}
                  </p>
                </div>

                <button
                  onClick={leaveOrDeleteRoom}
                  className="rounded-2xl border border-white/10 bg-black/20 px-4 py-2 text-sm font-bold text-white/75 transition hover:bg-white/10"
                >
                  {activeRoom.kind === "default" ? "Generalへ戻る" : "退室して削除"}
                </button>
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {activeMessages.length === 0 && (
                <div className="flex h-full min-h-[280px] items-center justify-center">
                  <div className="max-w-sm rounded-3xl border border-white/10 bg-black/20 p-6 text-center">
                    <div className="text-4xl">💬</div>
                    <p className="mt-3 font-bold">まだメッセージがありません</p>
                    <p className="mt-1 text-sm text-white/55">50文字以内で、軽く話しかけてみてください。</p>
                  </div>
                </div>
              )}

              {activeMessages.map((message) => {
                const mine = message.author === nickname;

                return (
                  <div key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-[78%] rounded-[1.5rem] px-4 py-3 shadow-lg ${
                        mine
                          ? "bg-gradient-to-r from-[#fd1d1d] to-[#fcb045] text-white"
                          : "border border-white/10 bg-black/25"
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-2 text-[11px] opacity-75">
                        <span className="font-bold">{message.author}</span>
                        <span>{timeLabel(message.createdAt)}</span>
                      </div>
                      <p className="break-words text-sm leading-6">{message.text}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-white/10 p-4">
              {notice && (
                <div className="mb-3 rounded-2xl border border-[#fcb045]/30 bg-[#fcb045]/10 px-4 py-3 text-sm text-[#ffe5be]">
                  {notice}
                </div>
              )}

              <form onSubmit={sendMessage} className="flex flex-col gap-3 md:flex-row">
                <div className="relative flex-1">
                  <input
                    value={messageText}
                    onChange={(event) => setMessageText(event.target.value)}
                    maxLength={MAX_MESSAGE_LENGTH}
                    className="w-full rounded-3xl border border-white/10 bg-black/25 px-5 py-4 pr-20 text-sm outline-none transition placeholder:text-white/35 focus:border-white/30"
                    placeholder="50文字以内で入力"
                  />
                  <span className="absolute right-5 top-1/2 -translate-y-1/2 text-xs text-white/45">
                    {messageText.length}/{MAX_MESSAGE_LENGTH}
                  </span>
                </div>

                <button className="rounded-3xl bg-white px-6 py-4 text-sm font-black text-[#17001f] shadow-lg transition hover:scale-[1.01] active:scale-[0.99]">
                  送信
                </button>
              </form>

              <p className="mt-3 text-xs leading-5 text-white/45">
                モック版のため、データはこのブラウザ内に保存されます。本番化する場合はSupabaseやFirebaseなどのDB/リアルタイム通信を追加してください。
              </p>
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
