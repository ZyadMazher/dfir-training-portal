/** URL-safe slug from a human title. */
export function slugifyTitle(title: string): string {
  const base = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");

  const clipped = base.slice(0, 80).replace(/-+$/g, "");
  return clipped.length >= 3 ? clipped : `case-${Date.now().toString(36)}`;
}

/** Append -2, -3, … until unique within an organization. */
export async function uniqueCaseSlug(
  organizationId: string,
  title: string,
  exists: (organizationId: string, slug: string) => Promise<boolean>,
): Promise<string> {
  const base = slugifyTitle(title);
  if (!(await exists(organizationId, base))) {
    return base;
  }
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${base.slice(0, 70)}-${n}`;
    if (!(await exists(organizationId, candidate))) {
      return candidate;
    }
  }
  return `${base.slice(0, 60)}-${Date.now().toString(36)}`;
}
