import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST() {
  return NextResponse.json({
    ok: false,
    error: "Realtime heartbeat is disabled. Use /api/rooms/[roomId]/join or /api/messages?roomId=... to refresh manually.",
  }, { status: 410 });
}
