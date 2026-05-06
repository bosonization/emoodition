import { NextResponse } from "next/server";
import { createAdminClient, requireUser } from "@/lib/supabase/server";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    roomId: string;
  }>;
};

export async function DELETE(request: Request, context: RouteContext) {
  const { roomId } = await context.params;
  const { user, error: authError } = await requireUser(request);
  if (!user) return NextResponse.json({ error: authError }, { status: 401 });

  const supabase = createAdminClient();

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("id,kind,created_by")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return NextResponse.json({ error: "ルームが見つかりません。" }, { status: 404 });
  }

  if (room.kind === "default") {
    return NextResponse.json({ error: "既存ルームは削除できません。" }, { status: 400 });
  }

  if (room.created_by !== user.id) {
    return NextResponse.json({ error: "作成者のみ削除できます。" }, { status: 403 });
  }

  const { error } = await supabase.from("rooms").delete().eq("id", roomId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
