/** Leaky bucket: every action adds heat, heat cools down over time. */
export class HeatMap {
  #m = new Map<string, { heat: number; at: number }>()
  add(key: string, amount: number, decayPerSecond: number, now = Date.now()): number {
    const e = this.#m.get(key)
    const heat = Math.max(0, (e?.heat ?? 0) - ((now - (e?.at ?? now)) / 1000) * decayPerSecond) + amount
    this.#m.set(key, { heat, at: now })
    return heat
  }
  reset(key: string) { this.#m.delete(key) }
  sweep(now = Date.now(), ageMs = 600_000) { for (const [k, v] of this.#m) if (now - v.at > ageMs) this.#m.delete(k) }
}
/** Sliding window: returns true when this hit reaches the limit. A limit of 0 never triggers. */
export class RateWindow {
  #m = new Map<string, number[]>()
  hit(key: string, count: number, seconds: number, now = Date.now()): boolean {
    if (count <= 0) return false
    const list = (this.#m.get(key) ?? []).filter(t => now - t < seconds * 1000)
    list.push(now); this.#m.set(key, list)
    return list.length >= count
  }
  reset(key: string) { this.#m.delete(key) }
  sweep(now = Date.now(), ageMs = 3_600_000) { for (const [k, v] of this.#m) if (now - (v.at(-1) ?? 0) > ageMs) this.#m.delete(k) }
}
