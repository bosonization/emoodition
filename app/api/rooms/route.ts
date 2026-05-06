import { NextResponse } from "next/server";
import { createAdminClient, requireUser } from "@/lib/supabase/server";
import { hashPassphrase } from "@/lib/passphrase";
import { cleanNickname, validateRoomName } from "@/lib/moderation";

export const runtime = "nodejs";

export async function GET() {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from("rooms")
    .select("id,name,kind,created_at,last_active_at")
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ rooms: data ?? [] });
}

export async function POST(request: Request) {
  const { user, error: authError } = await requireUser(request);
  if (!user) return NextResponse.json({ error: authError }, { status: 401 });

  const body = await request.json().catch(() => null);
  const name = String(body?.name || "").trim();
  const makePrivate = Boolean(body?.private);
  const passphrase = String(body?.passphrase || "").trim();
  const nickname = cleanNickname(String(body?.nickname || "Guest"));

  const roomNameError = validateRoomName(name);
  if (roomNameError) return NextResponse.json({ error: roomNameError }, { status: 400 });

  if (makePrivate && !passphrase) {
    return NextResponse.json({ error: "2人部屋にする場合は合言葉を入力してください。" }, { status: 400 });
  }

  const supabase = createAdminClient();

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .insert({
      name,
      kind: makePrivate ? "private" : "custom",
      created_by: user.id,
      last_active_at: new Date().toISOString(),
    })
    .select("id,name,kind,created_at,last_active_at")
    .single();

  if (roomError || !room) {
    return NextResponse.json({ error: roomError?.message || "ルーム作成に失敗しました。" }, { status: 500 });
  }

  if (makePrivate) {
    const { error: secretError } = await supabase.from("room_secrets").insert({
      room_id: room.id,
      passphrase_hash: hashPassphrase(passphrase),
    });

    if (secretError) {
      await supabase.from("rooms").delete().eq("id", room.id);
      return NextResponse.json({ error: secretError.message }, { status: 500 });
    }
  }

  await supabase.from("room_sessions").upsert({
    room_id: room.id,
    user_id: user.id,
    nickname,
    last_seen_at: new Date().toISOString(),
  });

  return NextResponse.json({ room }, { status: 201 });
}
