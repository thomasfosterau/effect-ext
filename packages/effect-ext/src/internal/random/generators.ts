/** The stateful generators behind `Random`: plain classes, so a draw is one method call. @internal */
import { philoxBlock, philoxFill } from "./philox.ts";
import { pcg32Fill, pcg32Next, pcg32Seed, type Pcg32State } from "./pcg32.ts";
import { MULBERRY32_INCREMENT, mulberry32, mulberry32Fill } from "./small.ts";
import { childWords, mulhi32, toDouble53 } from "./words.ts";

/** The methods every generator shares. @internal */
export abstract class Base {
  abstract readonly algorithm: string;
  abstract nextU32(): number;
  abstract fillU32(out: Uint32Array): Uint32Array;
  abstract split(name: number | string): Base;
  abstract clone(): Base;

  nextDouble(): number {
    const hi = this.nextU32();
    return toDouble53(hi, this.nextU32());
  }

  /** Lemire's nearly-divisionless method: unbiased in `[0, bound)` for `1 <= bound <= 2^32`. */
  nextBelow(bound: number): number {
    if (bound === 0x100000000) return this.nextU32();
    let u32 = this.nextU32();
    let lo = Math.imul(u32, bound) >>> 0;
    if (lo < bound) {
      const threshold = (0x100000000 - bound) % bound;
      while (lo < threshold) {
        u32 = this.nextU32();
        lo = Math.imul(u32, bound) >>> 0;
      }
    }
    return mulhi32(u32, bound);
  }

  fillDouble<A extends Float64Array | Float32Array>(out: A): A {
    for (let index = 0; index < out.length; index++) out[index] = this.nextDouble();
    return out;
  }
}

/** Philox4x32-10 run as a sequential generator: counter `(i, i_hi, stream0, stream1)`. @internal */
export class Philox extends Base {
  readonly algorithm = "philox4x32-10";
  private readonly buffer = new Uint32Array(4);
  private index = 4;
  private ctrLo = 0;
  private ctrHi = 0;
  readonly k0: number;
  readonly k1: number;
  readonly s0: number;
  readonly s1: number;
  constructor(k0: number, k1: number, s0: number, s1: number) {
    super();
    this.k0 = k0;
    this.k1 = k1;
    this.s0 = s0;
    this.s1 = s1;
  }

  nextU32(): number {
    if (this.index === 4) {
      philoxBlock(this.k0, this.k1, this.ctrLo, this.ctrHi, this.s0, this.s1, this.buffer, 0);
      this.ctrLo = (this.ctrLo + 1) >>> 0;
      this.ctrHi = (this.ctrHi + (this.ctrLo === 0 ? 1 : 0)) >>> 0;
      this.index = 0;
    }
    return this.buffer[this.index++];
  }

  fillU32(out: Uint32Array): Uint32Array {
    let index = 0;
    while (this.index < 4 && index < out.length) out[index++] = this.buffer[this.index++]!;
    const whole = index + Math.floor((out.length - index) / 4) * 4;
    const [lo, hi] = philoxFill(
      this.k0,
      this.k1,
      this.ctrLo,
      this.ctrHi,
      this.s0,
      this.s1,
      out,
      index,
      whole,
    );
    this.ctrLo = lo;
    this.ctrHi = hi;
    for (index = whole; index < out.length; index++) out[index] = this.nextU32();
    return out;
  }

  split(name: number | string): Philox {
    const [s0, s1] = childWords(this.s1, this.s0, name);
    return new Philox(this.k0, this.k1, s1, s0);
  }

  clone(): Philox {
    const copy = new Philox(this.k0, this.k1, this.s0, this.s1);
    copy.buffer.set(this.buffer);
    copy.index = this.index;
    copy.ctrLo = this.ctrLo;
    copy.ctrHi = this.ctrHi;
    return copy;
  }
}

/** PCG32 with a 64-bit seed and a 63-bit stream selector. @internal */
export class Pcg32 extends Base {
  readonly algorithm = "pcg32";
  private readonly seed: readonly [number, number];
  private readonly stream: readonly [number, number];
  private readonly state: Pcg32State;
  private constructor(
    seed: readonly [number, number],
    stream: readonly [number, number],
    state: Pcg32State,
  ) {
    super();
    this.seed = seed;
    this.stream = stream;
    this.state = state;
  }

  static make(seed: readonly [number, number], stream: readonly [number, number]): Pcg32 {
    return new Pcg32(seed, stream, pcg32Seed(seed[0], seed[1], stream[0], stream[1]));
  }

  nextU32(): number {
    return pcg32Next(this.state);
  }

  fillU32(out: Uint32Array): Uint32Array {
    pcg32Fill(this.state, out, 0, out.length);
    return out;
  }

  split(name: number | string): Pcg32 {
    return Pcg32.make(this.seed, childWords(this.stream[0], this.stream[1], name));
  }

  clone(): Pcg32 {
    return new Pcg32(this.seed, this.stream, this.state.slice());
  }
}

/** mulberry32: one 32-bit word of state, kept for data seeded with it. @internal */
export class Mulberry32 extends Base {
  readonly algorithm = "mulberry32";
  state: number;
  private readonly seed: number;
  constructor(seed: number, state = seed) {
    super();
    this.seed = seed;
    this.state = state;
  }

  nextU32(): number {
    this.state = (this.state + MULBERRY32_INCREMENT) >>> 0;
    return mulberry32(this.state);
  }

  /** Mulberry32's own float: one word over 2^32, as the sequences seeded with it were drawn. */
  nextFloat32(): number {
    return this.nextU32() / 4294967296;
  }

  fillU32(out: Uint32Array): Uint32Array {
    this.state = mulberry32Fill(this.state, out, 0, out.length);
    return out;
  }

  split(name: number | string): Mulberry32 {
    return new Mulberry32(childWords(0x6a09e667, this.seed, name)[1]);
  }

  clone(): Mulberry32 {
    return new Mulberry32(this.seed, this.state);
  }
}
