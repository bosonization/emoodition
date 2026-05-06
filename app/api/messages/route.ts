import { NextResponse } from "next/server";
import { createAdminClient, requireUser } from "@/lib/supabase/server";
import { cleanNickname, validateMessage } from "@/lib/moderation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const roomId = url.searchParams.get("roomId");

  if (!roomId) {
    return NextResponse.json({ error: "roomId is required." }, { status: 400 });
  }

  const supabase = createAdminClient();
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

  return NextResponse.json({ messages: data ?? [] });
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
    .select("id,kind")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return NextResponse.json({ error: "ルームが見つかりません。" }, { status: 404 });
  }

  const since = new Date(Date.now() - 45_000).toISOString();

  const { data: session } = await supabase
    .from("room_sessions")
    .select("room_id,user_id")
    .eq("room_id", roomId)
    .eq("user_id", user.id)
    .gte("last_seen_at", since)
    .maybeSingle();

  if (room.kind === "private" && !session) {
    return NextResponse.json({ error: "合言葉ルームに入室し直してください。" }, { status: 403 });
  }

  const now = new Date().toISOString();

  if (!session) {
    await supabase.from("room_sessions").upsert({
      room_id: roomId,
      user_id: user.id,
      nickname,
      last_seen_at: now,
    });
  }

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

  return NextResponse.json({ message }, { status: 201 });
}
