import { GameRoom } from "@/components/game-room";

export default async function RoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params;
  return <GameRoom roomId={roomId.toUpperCase()} />;
}
