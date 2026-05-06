import { NextResponse } from "next/server";
import { createAdminClient, requireUser } from "@/lib/supabase/server";
import { hashPassphrase } from "@/lib/passphrase";
import { cleanNickname, validateRoomName } from "@/lib/moderation";

export const runtime = "nodejs";

const ROOM_SELECT = "id,name,kind,passphrase_question,created_by,created_at,last_active_at";

export async function GET() {
  const supabase = createAdminClient();

  await cleanupRooms(supabase);

  const { data, error } = await supabase
    .from("rooms")
    .select(ROOM_SELECT)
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
  const passphraseQuestion = String(body?.passphraseQuestion || "").trim();
  const passphrase = String(body?.passphrase || "").trim();
  const nickname = cleanNickname(String(body?.nickname || "Guest"));

  const roomNameError = validateRoomName(name);
  if (roomNameError) return NextResponse.json({ error: roomNameError }, { status: 400 });

  if (makePrivate && !passphraseQuestion) {
    return NextResponse.json({ error: "合言葉つき部屋にする場合は質問を入力してください。" }, { status: 400 });
  }

  if (makePrivate && passphraseQuestion.length > 40) {
    return NextResponse.json({ error: "質問は40文字以内です。" }, { status: 400 });
  }

  if (makePrivate && !passphrase) {
    return NextResponse.json({ error: "合言葉つき部屋にする場合は合言葉を入力してください。" }, { status: 400 });
  }

  if (makePrivate && passphrase.length > 40) {
    return NextResponse.json({ error: "合言葉は40文字以内です。" }, { status: 400 });
  }

  const supabase = createAdminClient();
  const now = new Date().toISOString();

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .insert({
      name,
      kind: makePrivate ? "private" : "custom",
      passphrase_question: makePrivate ? passphraseQuestion : null,
      created_by: user.id,
      last_active_at: now,
    })
    .select(ROOM_SELECT)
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

  await supabase.from("room_accesses").upsert({
    room_id: room.id,
    user_id: user.id,
    nickname,
    last_accessed_at: now,
  });

  return NextResponse.json({ room }, { status: 201 });
}

async function cleanupRooms(supabase: ReturnType<typeof createAdminClient>) {
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const threeHoursAgo = new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString();

  await supabase
    .from("rooms")
    .delete()
    .neq("kind", "default")
    .or(`created_at.lt.${oneDayAgo},last_active_at.lt.${threeHoursAgo}`);
}
