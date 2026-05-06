import { NextResponse } from "next/server";
import { createAdminClient, requireUser } from "@/lib/supabase/server";
import { cleanNickname, validateMessage } from "@/lib/moderation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { user, error: authError } = await requireUser(request);
  if (!user) return NextResponse.json({ error: authError }, { status: 401 });

  const url = new URL(request.url);
  const roomId = url.searchParams.get("roomId");
  const nickname = cleanNickname(url.searchParams.get("nickname") || "Guest");

  if (!roomId) {
    return NextResponse.json({ error: "roomId is required." }, { status: 400 });
  }

  const supabase = createAdminClient();

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("id,kind,created_at,last_active_at")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return NextResponse.json({ error: "ルームが見つかりません。" }, { status: 404 });
  }

  if (room.kind !== "default") {
    const createdAt = new Date(room.created_at).getTime();
    const lastActiveAt = new Date(room.last_active_at).getTime();
    const nowMs = Date.now();

    if (nowMs - createdAt > 24 * 60 * 60 * 1000 || nowMs - lastActiveAt > 3 * 60 * 60 * 1000) {
      await supabase.from("rooms").delete().eq("id", roomId);
      return NextResponse.json({ error: "このルームは期限切れのため削除されました。" }, { status: 410 });
    }
  }

  const now = new Date().toISOString();

  await supabase.from("room_accesses").upsert({
    room_id: roomId,
    user_id: user.id,
    nickname,
    last_accessed_at: now,
  });

  await supabase.from("rooms").update({ last_active_at: now }).eq("id", roomId);

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from("messages")
    .select("id,room_id,user_id,nickname,body,created_at")
    .eq("room_id", roomId)
    .gte("created_at", since)
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ messages: data ?? [], refreshedAt: now });
}

export async function POST(request: Request) {
  const { user, error: authError } = await requireUser(request);
  if (!user) return NextResponse.json({ error: authError }, { status: 401 });

  const body = await request.json().catch(() => null);
  const roomId = String(body?.roomId || "").trim();
  const text = String(body?.body || "").trim();
  const nickname = cleanNickname(String(body?.nickname || "Guest"));

  if (!roomId) {
    return NextResponse.json({ error: "ルームが選択されていません。" }, { status: 400 });
  }

  const validationError = validateMessage(text);
  if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

  const supabase = createAdminClient();

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("id,kind,created_at,last_active_at")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return NextResponse.json({ error: "ルームが見つかりません。" }, { status: 404 });
  }

  if (room.kind !== "default") {
    const createdAt = new Date(room.created_at).getTime();
    const lastActiveAt = new Date(room.last_active_at).getTime();
    const nowMs = Date.now();

    if (nowMs - createdAt > 24 * 60 * 60 * 1000 || nowMs - lastActiveAt > 3 * 60 * 60 * 1000) {
      await supabase.from("rooms").delete().eq("id", roomId);
      return NextResponse.json({ error: "このルームは期限切れのため削除されました。" }, { status: 410 });
    }
  }

  const now = new Date().toISOString();

  await supabase.from("room_accesses").upsert({
    room_id: roomId,
    user_id: user.id,
    nickname,
    last_accessed_at: now,
  });

  const { data: message, error: messageError } = await supabase
    .from("messages")
    .insert({
      room_id: roomId,
      user_id: user.id,
      nickname,
      body: text,
      created_at: now,
    })
    .select("id,room_id,user_id,nickname,body,created_at")
    .single();

  if (messageError || !message) {
    return NextResponse.json({ error: messageError?.message || "送信に失敗しました。" }, { status: 500 });
  }

  await supabase.from("rooms").update({ last_active_at: now }).eq("id", roomId);

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const { data: messages } = await supabase
    .from("messages")
    .select("id,room_id,user_id,nickname,body,created_at")
    .eq("room_id", roomId)
    .gte("created_at", since)
    .order("created_at", { ascending: true });

  return NextResponse.json({ message, messages: messages ?? [], refreshedAt: now }, { status: 201 });
}
