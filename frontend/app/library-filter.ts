export function readFilterSelection(params: URLSearchParams, name: string): string[] | null {
  return params.has(name) ? params.getAll(name).filter(Boolean) : null;
}

export function setFilterSelection(
  params: URLSearchParams,
  name: string,
  values: string[],
  options: readonly { value: string }[],
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete(name);
  if (values.length !== options.length || options.some((option) => !values.includes(option.value))) {
    (values.length ? values : [""]).forEach((value) => next.append(name, value));
  }
  return next;
}

export function buildLibraryFilter(params: URLSearchParams) {
  const emptySelection = ["sourceKey", "category", "tag"].some((name) => params.has(name) && !params.getAll(name).some(Boolean));
  const filter = {
    keyword: params.get("q") ?? "",
    sourceKeys: params.getAll("sourceKey").filter(Boolean),
    categories: params.getAll("category").filter(Boolean).map((value) => value.slice(2)),
    tags: params.getAll("tag").filter(Boolean).map((value) => value.slice(2)),
    pageSize: 30,
  };
  return { emptySelection, filter };
}

export function toggleTagText(raw: string, tag: string): string {
  const seen = new Set<string>();
  const current: string[] = [];
  for (const part of raw.split(/[,，\n]/)) {
    const clean = part.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    current.push(clean);
  }
  const next = seen.has(tag) ? current.filter((item) => item !== tag) : [...current, tag];
  return next.join(", ");
}
