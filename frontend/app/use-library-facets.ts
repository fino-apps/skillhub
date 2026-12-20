import { useEffect, useState } from "react";
import { listFacets } from "@/generated/api-client";
import type { Facets } from "./library-api";
import { cachedFetch } from "./request-cache";

export function useLibraryFacets(libraryRevision: number, refresh: number) {
  const [facets, setFacets] = useState<Facets>({});

  useEffect(() => {
    let active = true;
    void cachedFetch("facets:all", () => listFacets<Facets>({}), { ttlMs: 60_000 }).then((result) => {
      if (active) setFacets(result);
    }, () => {});
    return () => { active = false; };
  }, [libraryRevision, refresh]);

  return facets;
}
