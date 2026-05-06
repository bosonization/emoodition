export type RoomKind = "default" | "custom" | "private";

export type ChatRoom = {
  id: string;
  name: string;
  kind: RoomKind;
  passphrase_question: string | null;
  created_by: string | null;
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
