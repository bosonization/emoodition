import { NextResponse } from "next/server";
import { createAdminClient, requireUser } from "@/lib/supabase/server";
import { cleanNickname } from "@/lib/moderation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const { user, error: authError } = await requireUser(request);
  if (!user) return NextResponse.json({ error: authError }, { status: 401 });

  const body = await request.json().catch(() => null);
  const roomId = String(body?.roomId || "").trim();
  const nickname = cleanNickname(String(body?.nickname || "Guest"));

  if (!roomId) {
    return NextResponse.json({ error: "roomId is required." }, { status: 400 });
  }

  const supabase = createAdminClient();
  const now = new Date().toISOString();

  const { error } = await supabase.from("room_sessions").upsert({
    room_id: roomId,
    user_id: user.id,
    nickname,
    last_seen_at: now,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await supabase.from("rooms").update({ last_active_at: now }).eq("id", roomId);

  return NextResponse.json({ ok: true });
}
