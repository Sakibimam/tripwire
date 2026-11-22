// Break Tripwire's 40-bit drill curve in the browser: baby-step/giant-step over y^2 = x^3 + ax + b (mod p).
// Constants match src/DrillCurve.sol and tools/gen_drill_curve.py.
export const P = 678315428977n, A = 615981375519n, N = 678316288201n;
export const G: Pt = [119330258258n, 474364327582n];
export const Q: Pt = [381223915680n, 6260917406n];

export type Pt = [bigint, bigint] | null;
const mod = (x: bigint) => ((x % P) + P) % P;

function inv(x: bigint): bigint {
  let [a, b, u, v] = [mod(x), P, 1n, 0n];
  while (b) { const q = a / b; [a, b] = [b, a - q * b]; [u, v] = [v, u - q * v]; }
  return mod(u);
}

export function add(p: Pt, q: Pt): Pt {
  if (!p) return q;
  if (!q) return p;
  if (p[0] === q[0]) {
    if (mod(p[1] + q[1]) === 0n) return null;
    const l = mod((3n * p[0] * p[0] + A) * inv(2n * p[1]));
    const x = mod(l * l - 2n * p[0]);
    return [x, mod(l * (p[0] - x) - p[1])];
  }
  const l = mod((q[1] - p[1]) * inv(q[0] - p[0]));
  const x = mod(l * l - p[0] - q[0]);
  return [x, mod(l * (p[0] - x) - p[1])];
}

export function mul(k: bigint, p: Pt): Pt {
  let r: Pt = null;
  for (; k > 0n; k >>= 1n, p = add(p, p)) if (k & 1n) r = add(r, p);
  return r;
}

/** Add `s` to every point with one shared inversion (Montgomery's trick). */
function addAll(pts: Pt[], s: [bigint, bigint]): Pt[] {
  const prefix: bigint[] = new Array(pts.length);
  let acc = 1n;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    prefix[i] = acc;
    if (p && p[0] !== s[0]) acc = mod(acc * (s[0] - p[0]));
  }
  let ia = inv(acc);
  const out: Pt[] = new Array(pts.length);
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    if (!p || p[0] === s[0]) { out[i] = add(p, s); continue; }
    const dxInv = mod(ia * prefix[i]);
    ia = mod(ia * (s[0] - p[0]));
    const l = mod((s[1] - p[1]) * dxInv);
    const x = mod(l * l - p[0] - s[0]);
    out[i] = [x, mod(l * (p[0] - x) - p[1])];
  }
  return out;
}

/** Find d with d*G == Q. Calls `progress(0..1)` and yields to the UI between batches. */
export async function breakDrill(progress: (f: number) => void = () => {}): Promise<bigint> {
  const tick = () => new Promise((r) => setTimeout(r));
  let m = 1n;
  while (m * m < N) m <<= 1n;
  while ((m - 1n) * (m - 1n) >= N) m--;
  const M = Number(m), K = 2048;

  // Baby steps: x(j*G) -> j, for 1 <= j < M, in K lanes stepped by K*G.
  const table = new Map<number, number>();
  let lane: Pt[] = [];
  for (let j = 1, p: Pt = G; j <= K; j++, p = add(p, G)) lane.push(p);
  const KG = mul(BigInt(K), G) as [bigint, bigint];
  for (let base = 1; base < M; base += K) {
    for (let i = 0; i < K && base + i < M; i++) { const p = lane[i]; if (p) table.set(Number(p[0]), base + i); }
    lane = addAll(lane, KG);
    if ((base / K) % 16 < 1) { progress((0.5 * base) / M); await tick(); }
  }

  // Giant steps: Q - i*(M*G), again K lanes at a time.
  const negMG = mul(N - m, G) as [bigint, bigint];
  let giants: Pt[] = [];
  for (let i = 0, p: Pt = Q; i < K; i++, p = add(p, negMG)) giants.push(p);
  const stride = mul(BigInt(K), negMG) as [bigint, bigint];
  for (let base = 0; base <= M; base += K) {
    for (let i = 0; i < K; i++) {
      const r = giants[i], im = BigInt(base + i) * m;
      const j = r ? table.get(Number(r[0])) : 0;
      if (j === undefined) continue;
      for (const d of [mod2(im + BigInt(j)), mod2(im - BigInt(j))]) {
        const c = mul(d, G);
        if (d !== 0n && c && c[0] === Q![0] && c[1] === Q![1]) { progress(1); return d; }
      }
    }
    giants = addAll(giants, stride);
    if ((base / K) % 16 < 1) { progress(0.5 + (0.5 * base) / M); await tick(); }
  }
  throw new Error("drill key not found");
}
const mod2 = (x: bigint) => ((x % N) + N) % N;
