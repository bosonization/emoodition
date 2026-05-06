export type RoomKind = "default" | "custom" | "private";

export type ChatRoom = {
  id: string;
  name: string;
  kind: RoomKind;
  created_at: string;
  last_active_at: string;
};

export type ChatMessage = {
  id: string;
  room_id: string;
  user_id: string;
  nickname: string;
  body: string;
  created_at: string;
};

export type RoomSession = {
  room_id: string;
  user_id: string;
  nickname: string;
  last_seen_at: string;
};
