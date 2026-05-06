"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import {
  MAX_MESSAGE_LENGTH,
  cleanNickname,
  validateMessage,
  validateRoomName,
} from "@/lib/moderation";
import type { ChatMessage, ChatRoom, RoomSession } from "@/lib/types";

const HEARTBEAT_MS = 20_000;
const PRESENCE_WINDOW_MS = 45_000;

function timeLabel(timestamp: string) {
  return new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function defaultNickname() {
  if (typeof window === "undefined") return "Guest";
  const stored = localStorage.getItem("emoodition-nickname-v2");
  if (stored) return stored;

  const randomName = `Guest${Math.floor(1000 + Math.random() * 9000)}`;
  localStorage.setItem("emoodition-nickname-v2", randomName);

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
  const [sessions, setSessions] = useState<RoomSession[]>([]);
  const [activeRoomId, setActiveRoomId] = useState("");
  const [nickname, setNickname] = useState("Guest");
  const [messageText, setMessageText] = useState("");
  const [roomName, setRoomName] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [makePrivate, setMakePrivate] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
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
  const onlineCounts = useMemo(() => {
    const now = Date.now();
    const counts: Record<string, number> = {};

    sessions.forEach((session) => {
      const lastSeen = new Date(session.last_seen_at).getTime();
      if (now - lastSeen > PRESENCE_WINDOW_MS) return;
      counts[session.room_id] = (counts[session.room_id] || 0) + 1;
    });

    return counts;
  }, [sessions]);

  const activePresenceCount = activeRoom ? onlineCounts[activeRoom.id] || 0 : 0;

  const loadRooms = useCallback(async () => {
    if (!supabase) return;

    const { data, error } = await supabase
      .from("rooms")
      .select("id,name,kind,created_at,last_active_at")
      .order("created_at", { ascending: true });

    if (error) throw error;

    const nextRooms = (data || []) as ChatRoom[];
    setRooms(nextRooms);

    if (!activeRoomId && nextRooms.length > 0) {
      const general = nextRooms.find((room) => room.name === "General") || nextRooms[0];
      setActiveRoomId(general.id);
    }

    if (activeRoomId && !nextRooms.some((room) => room.id === activeRoomId)) {
      const general = nextRooms.find((room) => room.name === "General") || nextRooms[0];
      setActiveRoomId(general?.id || "");
      setNotice("現在のルームが削除されたため、Generalに戻りました。");
    }
  }, [activeRoomId, supabase]);

  const loadMessages = useCallback(
    async (roomId: string) => {
      if (!supabase || !roomId) return;

      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

      const { data, error } = await supabase
        .from("messages")
        .select("id,room_id,user_id,nickname,body,created_at")
        .eq("room_id", roomId)
        .gte("created_at", since)
        .order("created_at", { ascending: true });

      if (error) throw error;
      setMessages((data || []) as ChatMessage[]);
    },
    [supabase]
  );

  const loadSessions = useCallback(async () => {
    if (!supabase) return;

    const since = new Date(Date.now() - PRESENCE_WINDOW_MS).toISOString();

    const { data, error } = await supabase
      .from("room_sessions")
      .select("room_id,user_id,nickname,last_seen_at")
      .gte("last_seen_at", since);

    if (error) throw error;
    setSessions((data || []) as RoomSession[]);
  }, [supabase]);

  const refreshAll = useCallback(async () => {
    try {
      await Promise.all([loadRooms(), loadSessions()]);
      if (activeRoomId) await loadMessages(activeRoomId);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "データ取得に失敗しました。");
    }
  }, [activeRoomId, loadMessages, loadRooms, loadSessions]);

  const joinRoom = useCallback(
    async (room: ChatRoom, passphraseInput?: string) => {
      if (!accessToken) return;

      await apiFetch<{ room: ChatRoom }>(`/api/rooms/${room.id}/join`, accessToken, {
        method: "POST",
        body: JSON.stringify({
          passphrase: passphraseInput || "",
          nickname,
        }),
      });

      joinedRoomRef.current[room.id] = true;
      setActiveRoomId(room.id);
      await loadSessions();
      await loadMessages(room.id);
    },
    [accessToken, loadMessages, loadSessions, nickname]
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
    if (!ready || !supabase) return;

    const client = supabase;

    refreshAll();

    const channel = client
      .channel("emoodition-public-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms" }, () => {
        loadRooms().catch(() => setNotice("ルーム更新の取得に失敗しました。"));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "room_sessions" }, () => {
        loadSessions().catch(() => setNotice("入室状況の取得に失敗しました。"));
      })
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  }, [loadRooms, loadSessions, ready, refreshAll, supabase]);

  useEffect(() => {
    if (!ready || !supabase || !activeRoomId) return;

    const client = supabase;

    loadMessages(activeRoomId).catch(() => setNotice("メッセージ取得に失敗しました。"));

    const channel = client
      .channel(`emoodition-messages-${activeRoomId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "messages",
          filter: `room_id=eq.${activeRoomId}`,
        },
        () => {
          loadMessages(activeRoomId).catch(() => setNotice("メッセージ更新の取得に失敗しました。"));
        }
      )
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  }, [activeRoomId, loadMessages, ready, supabase]);

  useEffect(() => {
    if (!ready || !accessToken || !activeRoom || !nickname) return;

    let cancelled = false;

    const heartbeat = async () => {
      if (cancelled) return;

      try {
        await apiFetch("/api/heartbeat", accessToken, {
          method: "POST",
          body: JSON.stringify({
            roomId: activeRoom.id,
            nickname,
          }),
        });
        await loadSessions();
      } catch {
        // Heartbeatは瞬間的な失敗があり得るため、画面には騒がしく出さない。
      }
    };

    heartbeat();
    const timer = window.setInterval(heartbeat, HEARTBEAT_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [accessToken, activeRoom, loadSessions, nickname, ready]);

  useEffect(() => {
    if (!ready || !accessToken || rooms.length === 0 || !activeRoom) return;
    if (joinedRoomRef.current[activeRoom.id]) return;

    if (activeRoom.kind !== "private") {
      joinRoom(activeRoom).catch(() => {
        // 初期入室に失敗しても、送信時に再試行される。
      });
    }
  }, [accessToken, activeRoom, joinRoom, ready, rooms.length]);

  function updateNickname(value: string) {
    const cleanName = cleanNickname(value);
    setNickname(cleanName);
    localStorage.setItem("emoodition-nickname-v2", cleanName);
  }

  async function handleRoomClick(room: ChatRoom) {
    setNotice("");

    if (room.kind === "private") {
      const phrase = window.prompt("この部屋の合言葉を入力してください。") || "";

      try {
        setBusy(true);
        await joinRoom(room, phrase);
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
    const phrase = passphrase.trim();

    const roomNameError = validateRoomName(name);
    if (roomNameError) {
      setNotice(roomNameError);
      return;
    }

    if (makePrivate && !phrase) {
      setNotice("2人部屋にする場合は合言葉を入力してください。");
      return;
    }

    try {
      setBusy(true);

      const { room } = await apiFetch<{ room: ChatRoom }>("/api/rooms", accessToken, {
        method: "POST",
        body: JSON.stringify({
          name,
          private: makePrivate,
          passphrase: phrase,
          nickname,
        }),
      });

      joinedRoomRef.current[room.id] = true;
      setRoomName("");
      setPassphrase("");
      setMakePrivate(false);
      await loadRooms();
      await loadSessions();
      setActiveRoomId(room.id);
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

      await apiFetch("/api/messages", accessToken, {
        method: "POST",
        body: JSON.stringify({
          roomId: activeRoom.id,
          body: text,
          nickname,
        }),
      });

      setMessageText("");
      await loadMessages(activeRoom.id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "送信に失敗しました。");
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
              SUPABASE REALTIME MINI CHAT
            </div>
            <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">
              e
              <span className="bg-gradient-to-r from-[#833ab4] via-[#fd1d1d] to-[#fcb045] bg-clip-text text-transparent">
                Moodition
              </span>
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/70">
              登録不要の匿名リアルタイムチャット。URL・ID交換・成人向けキーワードはAPI側でもブロックします。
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
                const count = onlineCounts[room.id] || 0;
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
                      {activeRoom.kind === "private"
                        ? `2人部屋 / ${activePresenceCount}/2`
                        : `${activePresenceCount} online`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-white/50">
                    メッセージは24時間で削除。画像交換はできません。匿名ID: {currentUserId.slice(0, 8)}
                  </p>
                </div>

                <button
                  onClick={() => refreshAll()}
                  disabled={busy}
                  className="rounded-2xl border border-white/10 bg-black/20 px-4 py-2 text-sm font-bold text-white/75 transition hover:bg-white/10"
                >
                  更新
                </button>
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {messages.length === 0 && (
                <div className="flex h-full min-h-[280px] items-center justify-center">
                  <div className="max-w-sm rounded-3xl border border-white/10 bg-black/20 p-6 text-center">
                    <div className="text-4xl">💬</div>
                    <p className="mt-3 font-bold">まだメッセージがありません</p>
                    <p className="mt-1 text-sm text-white/55">50文字以内で、軽く話しかけてみてください。</p>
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
                この版はSupabase Realtime対応です。作成ルームは入室者がいなくなるとCronで削除されます。
              </p>
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
