export const discoveryBoards = [
  { value: "all-time", label: "总榜" },
  { value: "trending", label: "趋势榜" },
  { value: "hot", label: "热门榜" },
] as const;

export function discoveryBoard(search: string) {
  const value = new URLSearchParams(search).get("board");
  return discoveryBoards.find((board) => board.value === value)?.value ?? "all-time";
}
