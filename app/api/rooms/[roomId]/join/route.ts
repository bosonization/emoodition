import { NextResponse } from "next/server";
import { createAdminClient, requireUser } from "@/lib/supabase/server";
import { hashPassphrase } from "@/lib/passphrase";
import { cleanNickname } from "@/lib/moderation";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    roomId: string;
  }>;
};

export async function POST(request: Request, context: RouteContext) {
  const { roomId } = await context.params;
  const { user, error: authError } = await requireUser(request);
  if (!user) return NextResponse.json({ error: authError }, { status: 401 });

  const body = await request.json().catch(() => null);
  const passphrase = String(body?.passphrase || "").trim();
  const nickname = cleanNickname(String(body?.nickname || "Guest"));

  const supabase = createAdminClient();

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("id,name,kind,created_at,last_active_at")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return NextResponse.json({ error: "ルームが見つかりません。" }, { status: 404 });
  }

  if (room.kind === "private") {
    if (!passphrase) {
      return NextResponse.json({ error: "合言葉を入力してください。" }, { status: 400 });
    }

    const { data: secret, error: secretError } = await supabase
      .from("room_secrets")
      .select("passphrase_hash")
      .eq("room_id", roomId)
      .single();

    if (secretError || !secret || secret.passphrase_hash !== hashPassphrase(passphrase)) {
      return NextResponse.json({ error: "合言葉が違います。" }, { status: 403 });
    }

    const since = new Date(Date.now() - 45_000).toISOString();

    const { data: activeSessions, error: activeSessionsError } = await supabase
      .from("room_sessions")
      .select("user_id")
      .eq("room_id", roomId)
      .gte("last_seen_at", since);

    if (activeSessionsError) {
      return NextResponse.json({ error: activeSessionsError.message }, { status: 500 });
    }

    const alreadyInside = activeSessions?.some((session) => session.user_id === user.id) ?? false;

    if (!alreadyInside && (activeSessions?.length ?? 0) >= 2) {
      return NextResponse.json({ error: "この合言葉ルームは2人までです。" }, { status: 409 });
    }
  }

  const now = new Date().toISOString();

  const { error: sessionError } = await supabase.from("room_sessions").upsert({
    room_id: roomId,
    user_id: user.id,
    nickname,
    last_seen_at: now,
  });

  if (sessionError) {
    return NextResponse.json({ error: sessionError.message }, { status: 500 });
  }

  await supabase.from("rooms").update({ last_active_at: now }).eq("id", roomId);

  return NextResponse.json({ room });
}
