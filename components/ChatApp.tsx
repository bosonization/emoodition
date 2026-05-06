"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import {
  MAX_MESSAGE_LENGTH,
  cleanNickname,
  validateMessage,
  validateRoomName,
} from "@/lib/moderation";
import type { ChatMessage, ChatRoom } from "@/lib/types";

const MANUAL_REFRESH_COOLDOWN_MS = 10_000;
const AUTO_REFRESH_MS = 60_000;

function timeLabel(timestamp: string) {
  return new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function dateTimeLabel(timestamp: string) {
  return new Intl.DateTimeFormat("ja-JP", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function defaultNickname() {
  if (typeof window === "undefined") return "Guest";
  const stored = localStorage.getItem("emoodition-nickname-v3");
  if (stored) return stored;

  const randomName = `Guest${Math.floor(1000 + Math.random() * 9000)}`;
  localStorage.setItem("emoodition-nickname-v3", randomName);

  return randomName;
}

async function apiFetch<T>(path: string, accessToken: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
      ...(init?.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data?.error || "通信に失敗しました。");
  }

  return data as T;
}

export default function ChatApp() {
  const [ready, setReady] = useState(false);
  const [configError, setConfigError] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [currentUserId, setCurrentUserId] = useState("");
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeRoomId, setActiveRoomId] = useState("");
  const [nickname, setNickname] = useState("Guest");
  const [messageText, setMessageText] = useState("");
  const [roomName, setRoomName] = useState("");
  const [passphraseQuestion, setPassphraseQuestion] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [makePrivate, setMakePrivate] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastRefreshAt, setLastRefreshAt] = useState<number>(0);
  const [lastRefreshLabel, setLastRefreshLabel] = useState("");
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const joinedRoomRef = useRef<Record<string, boolean>>({});

  const supabase = useMemo(() => {
    try {
      return getBrowserSupabase();
    } catch (error) {
      setConfigError(error instanceof Error ? error.message : "Supabase設定が見つかりません。");
      return null;
    }
  }, []);

  const activeRoom = rooms.find((room) => room.id === activeRoomId) || rooms[0];
  const activeRoomIsMine = Boolean(activeRoom?.created_by && activeRoom.created_by === currentUserId);
  const canManualRefresh = Date.now() - lastRefreshAt >= MANUAL_REFRESH_COOLDOWN_MS;

  const activeRoomStatus = useMemo(() => {
    if (!activeRoom || activeRoom.kind === "default") {
      return "既存ルームは常設です。";
    }

    const createdAt = new Date(activeRoom.created_at).getTime();
    const lastActiveAt = new Date(activeRoom.last_active_at).getTime();

    const expiresAt = createdAt + 24 * 60 * 60 * 1000;
    const idleDeletesAt = lastActiveAt + 3 * 60 * 60 * 1000;

    return `作成ルームは24時間で削除。最終アクセスから3時間更新がない場合も削除。期限 ${dateTimeLabel(new Date(Math.min(expiresAt, idleDeletesAt)).toISOString())}`;
  }, [activeRoom]);

  const loadRooms = useCallback(async () => {
    if (!accessToken) return;

    const data = await apiFetch<{ rooms: ChatRoom[] }>("/api/rooms", accessToken);
    setRooms(data.rooms);

    if (!activeRoomId && data.rooms.length > 0) {
      const general = data.rooms.find((room) => room.name === "General") || data.rooms[0];
      setActiveRoomId(general.id);
    }

    if (activeRoomId && !data.rooms.some((room) => room.id === activeRoomId)) {
      const general = data.rooms.find((room) => room.name === "General") || data.rooms[0];
      setActiveRoomId(general?.id || "");
      setMessages([]);
      setNotice("現在のルームは期限切れまたは削除済みのため、Generalに戻りました。");
    }
  }, [accessToken, activeRoomId]);

  const loadMessages = useCallback(
    async (roomId: string, options?: { force?: boolean; quiet?: boolean }) => {
      if (!accessToken || !roomId) return;

      const nowMs = Date.now();

      if (!options?.force && nowMs - lastRefreshAt < MANUAL_REFRESH_COOLDOWN_MS) {
        const remain = Math.ceil((MANUAL_REFRESH_COOLDOWN_MS - (nowMs - lastRefreshAt)) / 1000);
        if (!options?.quiet) setNotice(`更新はあと${remain}秒待ってください。`);
        return;
      }

      const params = new URLSearchParams({
        roomId,
        nickname,
      });

      const data = await apiFetch<{ messages: ChatMessage[]; refreshedAt: string }>(
        `/api/messages?${params.toString()}`,
        accessToken
      );

      setMessages(data.messages);
      setLastRefreshAt(Date.now());
      setLastRefreshLabel(timeLabel(data.refreshedAt));
      if (!options?.quiet) setNotice("最新の内容を取得しました。");
    },
    [accessToken, lastRefreshAt, nickname]
  );

  const refreshCurrentRoom = useCallback(
    async (options?: { force?: boolean; quiet?: boolean }) => {
      if (!activeRoom) return;

      try {
        await loadMessages(activeRoom.id, options);
        await loadRooms();
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "更新に失敗しました。");
      }
    },
    [activeRoom, loadMessages, loadRooms]
  );

  const joinRoom = useCallback(
    async (room: ChatRoom, passphraseInput?: string) => {
      if (!accessToken) return;

      const { room: joinedRoom } = await apiFetch<{ room: ChatRoom }>(`/api/rooms/${room.id}/join`, accessToken, {
        method: "POST",
        body: JSON.stringify({
          passphrase: passphraseInput || "",
          nickname,
        }),
      });

      joinedRoomRef.current[room.id] = true;
      setActiveRoomId(room.id);
      setRooms((current) => current.map((item) => (item.id === joinedRoom.id ? joinedRoom : item)));
      setLastRefreshAt(0);
      await loadMessages(room.id, { force: true, quiet: true });
    },
    [accessToken, loadMessages, nickname]
  );

  useEffect(() => {
    if (!supabase) return;

    const client = supabase;
    let cancelled = false;

    async function boot() {
      try {
        const savedNickname = defaultNickname();
        setNickname(savedNickname);

        const {
          data: { session: existingSession },
        } = await client.auth.getSession();

        const session =
          existingSession ||
          (await client.auth.signInAnonymously()).data.session;

        if (!session?.access_token || !session.user?.id) {
          throw new Error("匿名ログインに失敗しました。SupabaseでAnonymous Sign-Insを有効にしてください。");
        }

        if (cancelled) return;

        setAccessToken(session.access_token);
        setCurrentUserId(session.user.id);
        setReady(true);
      } catch (error) {
        setConfigError(error instanceof Error ? error.message : "起動に失敗しました。");
      }
    }

    boot();

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) {
        setAccessToken(session.access_token);
        setCurrentUserId(session.user.id);
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [supabase]);

  useEffect(() => {
    if (!ready || !accessToken) return;

    loadRooms().catch((error) => {
      setNotice(error instanceof Error ? error.message : "ルーム取得に失敗しました。");
    });
  }, [accessToken, loadRooms, ready]);

  useEffect(() => {
    if (!ready || !accessToken || rooms.length === 0 || !activeRoom) return;
    if (joinedRoomRef.current[activeRoom.id]) return;

    if (activeRoom.kind !== "private") {
      joinRoom(activeRoom).catch(() => {
        // 初期入室に失敗しても、手動更新・送信時に再試行される。
      });
    }
  }, [accessToken, activeRoom, joinRoom, ready, rooms.length]);

  useEffect(() => {
    if (!autoRefreshEnabled || !ready || !activeRoom) return;

    const timer = window.setInterval(() => {
      refreshCurrentRoom({ force: true, quiet: true });
    }, AUTO_REFRESH_MS);

    return () => window.clearInterval(timer);
  }, [activeRoom, autoRefreshEnabled, ready, refreshCurrentRoom]);

  function updateNickname(value: string) {
    const cleanName = cleanNickname(value);
    setNickname(cleanName);
    localStorage.setItem("emoodition-nickname-v3", cleanName);
  }

  async function handleRoomClick(room: ChatRoom) {
    setNotice("");

    if (room.kind === "private" && !joinedRoomRef.current[room.id]) {
      const question = room.passphrase_question ? `質問: ${room.passphrase_question}\n\n合言葉を入力してください。` : "合言葉を入力してください。";
      const phrase = window.prompt(question) || "";

      try {
        setBusy(true);
        await joinRoom(room, phrase);
        await loadRooms();
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "入室に失敗しました。");
      } finally {
        setBusy(false);
      }

      return;
    }

    try {
      setBusy(true);
      await joinRoom(room);
      await loadRooms();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "入室に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function createRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");

    if (!accessToken) return;

    const name = roomName.trim();
    const question = passphraseQuestion.trim();
    const phrase = passphrase.trim();

    const roomNameError = validateRoomName(name);
    if (roomNameError) {
      setNotice(roomNameError);
      return;
    }

    if (makePrivate && !question) {
      setNotice("合言葉つき部屋にする場合は質問を入力してください。");
      return;
    }

    if (makePrivate && !phrase) {
      setNotice("合言葉つき部屋にする場合は合言葉を入力してください。");
      return;
    }

    try {
      setBusy(true);

      const { room } = await apiFetch<{ room: ChatRoom }>("/api/rooms", accessToken, {
        method: "POST",
        body: JSON.stringify({
          name,
          private: makePrivate,
          passphraseQuestion: question,
          passphrase: phrase,
          nickname,
        }),
      });

      joinedRoomRef.current[room.id] = true;
      setRoomName("");
      setPassphraseQuestion("");
      setPassphrase("");
      setMakePrivate(false);
      await loadRooms();
      setActiveRoomId(room.id);
      setLastRefreshAt(0);
      await loadMessages(room.id, { force: true, quiet: true });
      setNotice("ルームを作成しました。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "ルーム作成に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");

    if (!accessToken || !activeRoom) return;

    const text = messageText.trim();
    const validationError = validateMessage(text);

    if (validationError) {
      setNotice(validationError);
      return;
    }

    try {
      setBusy(true);

      const data = await apiFetch<{ messages?: ChatMessage[]; refreshedAt?: string }>("/api/messages", accessToken, {
        method: "POST",
        body: JSON.stringify({
          roomId: activeRoom.id,
          body: text,
          nickname,
        }),
      });

      setMessageText("");

      if (data.messages) {
        setMessages(data.messages);
        setLastRefreshAt(Date.now());
        setLastRefreshLabel(data.refreshedAt ? timeLabel(data.refreshedAt) : timeLabel(new Date().toISOString()));
      } else {
        await loadMessages(activeRoom.id, { force: true, quiet: true });
      }

      await loadRooms();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "送信に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function deleteCurrentRoom() {
    if (!activeRoom || activeRoom.kind === "default" || !accessToken) return;

    const ok = window.confirm(`「${activeRoom.name}」を削除しますか？`);
    if (!ok) return;

    try {
      setBusy(true);
      await apiFetch(`/api/rooms/${activeRoom.id}`, accessToken, {
        method: "DELETE",
      });
      await loadRooms();
      setActiveRoomId("");
      setMessages([]);
      setNotice("ルームを削除しました。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "削除に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  if (configError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#100014] px-4 text-white">
        <div className="max-w-xl rounded-[2rem] border border-white/10 bg-white/10 p-6 shadow-2xl backdrop-blur">
          <h1 className="text-3xl font-black">eMoodition</h1>
          <p className="mt-4 text-sm leading-6 text-white/75">{configError}</p>
          <p className="mt-4 text-xs leading-5 text-white/50">
            `.env.local` に Supabase のURL、anon key、service role keyを設定し、Supabase側でAnonymous Sign-Insを有効化してください。
          </p>
        </div>
      </main>
    );
  }

  if (!ready) {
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
              MANUAL REFRESH MINI CHAT
            </div>
            <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">
              e
              <span className="bg-gradient-to-r from-[#833ab4] via-[#fd1d1d] to-[#fcb045] bg-clip-text text-transparent">
                Moodition
              </span>
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/70">
              リアルタイム購読なし。部屋選択時と更新ボタンで最新内容を取得します。手動更新は10秒に1回までです。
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
                {rooms.length} rooms
              </span>
            </div>

            <div className="space-y-2">
              {rooms.map((room) => {
                const isActive = room.id === activeRoom?.id;

                return (
                  <button
                    key={room.id}
                    onClick={() => handleRoomClick(room)}
                    disabled={busy}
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
                          {room.kind === "custom" && "作成ルーム / 24時間 or 3時間無アクセスで削除"}
                          {room.kind === "private" && `合言葉つき / ${room.passphrase_question || "質問あり"}`}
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
                        {room.kind !== "default" && (
                          <span className="text-[10px] text-white/45">
                            最終 {dateTimeLabel(room.last_active_at)}
                          </span>
                        )}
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
                質問＋合言葉つき部屋にする
              </label>

              {makePrivate && (
                <div className="space-y-3">
                  <input
                    value={passphraseQuestion}
                    onChange={(event) => setPassphraseQuestion(event.target.value)}
                    className="mt-3 w-full rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-sm outline-none transition placeholder:text-white/35 focus:border-white/30"
                    maxLength={40}
                    placeholder="質問 例: 好きな色は？"
                  />
                  <input
                    value={passphrase}
                    onChange={(event) => setPassphrase(event.target.value)}
                    className="w-full rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-sm outline-none transition placeholder:text-white/35 focus:border-white/30"
                    maxLength={40}
                    placeholder="合言葉"
                  />
                </div>
              )}

              <button
                disabled={busy}
                className="mt-3 w-full rounded-2xl bg-gradient-to-r from-[#833ab4] via-[#fd1d1d] to-[#fcb045] px-4 py-3 text-sm font-black shadow-lg transition hover:scale-[1.01] active:scale-[0.99]"
              >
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
                      {activeRoom.kind === "private" ? "質問＋合言葉つき" : activeRoom.kind === "custom" ? "作成ルーム" : "常設"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-white/50">
                    {activeRoomStatus} {lastRefreshLabel && `最終取得 ${lastRefreshLabel}`}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <label className="flex items-center gap-2 rounded-2xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-white/70">
                    <input
                      type="checkbox"
                      checked={autoRefreshEnabled}
                      onChange={(event) => setAutoRefreshEnabled(event.target.checked)}
                      className="h-4 w-4 accent-[#fd1d1d]"
                    />
                    1分自動更新
                  </label>

                  {activeRoom.kind !== "default" && activeRoomIsMine && (
                    <button
                      onClick={deleteCurrentRoom}
                      disabled={busy}
                      className="rounded-2xl border border-[#fd1d1d]/30 bg-[#fd1d1d]/15 px-4 py-2 text-sm font-bold text-white/80 transition hover:bg-[#fd1d1d]/25"
                    >
                      削除
                    </button>
                  )}

                  <button
                    onClick={() => refreshCurrentRoom({ force: false })}
                    disabled={busy || !canManualRefresh}
                    className="rounded-2xl border border-white/10 bg-black/20 px-4 py-2 text-sm font-bold text-white/75 transition hover:bg-white/10"
                  >
                    {canManualRefresh ? "更新" : "10秒待機"}
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {messages.length === 0 && (
                <div className="flex h-full min-h-[280px] items-center justify-center">
                  <div className="max-w-sm rounded-3xl border border-white/10 bg-black/20 p-6 text-center">
                    <div className="text-4xl">💬</div>
                    <p className="mt-3 font-bold">まだメッセージがありません</p>
                    <p className="mt-1 text-sm text-white/55">部屋選択時または更新ボタンで最新内容を取得します。</p>
                  </div>
                </div>
              )}

              {messages.map((message) => {
                const mine = message.user_id === currentUserId;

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
                        <span className="font-bold">{message.nickname}</span>
                        <span>{timeLabel(message.created_at)}</span>
                      </div>
                      <p className="break-words text-sm leading-6">{message.body}</p>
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

                <button
                  disabled={busy || !activeRoom}
                  className="rounded-3xl bg-white px-6 py-4 text-sm font-black text-[#17001f] shadow-lg transition hover:scale-[1.01] active:scale-[0.99]"
                >
                  送信
                </button>
              </form>

              <p className="mt-3 text-xs leading-5 text-white/45">
                Realtimeは使っていません。送信時・部屋選択時・更新時のみ取得します。画像投稿なし、URL/ID/成人向けキーワードはAPI側でブロックします。
              </p>
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
