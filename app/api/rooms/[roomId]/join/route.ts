import { NextResponse } from "next/server";
import { createAdminClient, requireUser } from "@/lib/supabase/server";
import { hashPassphrase } from "@/lib/passphrase";
import { cleanNickname } from "@/lib/moderation";

export const runtime = "nodejs";

const ROOM_SELECT = "id,name,kind,passphrase_question,created_by,created_at,last_active_at";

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
    .select(ROOM_SELECT)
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
  }

  const now = new Date().toISOString();

  const { error: accessError } = await supabase.from("room_accesses").upsert({
    room_id: roomId,
    user_id: user.id,
    nickname,
    last_accessed_at: now,
  });

  if (accessError) {
    return NextResponse.json({ error: accessError.message }, { status: 500 });
  }

  const { data: updatedRoom } = await supabase
    .from("rooms")
    .update({ last_active_at: now })
    .eq("id", roomId)
    .select(ROOM_SELECT)
    .single();

  return NextResponse.json({ room: updatedRoom ?? { ...room, last_active_at: now } });
}
