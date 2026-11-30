import { useLayoutEffect, useRef } from "react";

export function useDetailTabScroll(secondary: boolean) {
  const positions = useRef([0, 0]);
  const previous = useRef(secondary);

  useLayoutEffect(() => {
    if (previous.current === secondary) return;
    previous.current = secondary;
    window.scrollTo(0, positions.current[Number(secondary)]);
  }, [secondary]);

  return () => { positions.current[Number(secondary)] = window.scrollY; };
}
