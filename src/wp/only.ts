/** KM_ONLY=stores,pages … limits getStaticPaths to some route families (fast partial builds while porting). Empty = all. */
const ONLY = (process.env.KM_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
export function only(family: string): boolean {
  return ONLY.length === 0 || ONLY.includes(family);
}
