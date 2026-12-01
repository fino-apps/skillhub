import { Flame, TrendingUp, Trophy } from "lucide-react";

export const discoveryBoards = [
  { value: "all-time", label: "总榜", icon: Trophy },
  { value: "trending", label: "趋势榜", icon: TrendingUp },
  { value: "hot", label: "热门榜", icon: Flame },
] as const;

export function discoveryBoard(search: string) {
  const value = new URLSearchParams(search).get("board");
  return discoveryBoards.find((board) => board.value === value)?.value ?? "all-time";
}
