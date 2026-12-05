// fallow-ignore-file complexity
// fallow-ignore-file code-duplication
/**
 * Element-wise kernels for `LazyFrame` expressions: arithmetic, comparisons
 * and Kleene logic over two operands, each a column or a broadcast scalar
 * (`stride` 0), with nulls propagated.
 */
import * as Bitmap from "./bitmap.ts";

/** One side of a binary operation. */
export interface Operand {
  readonly values: ArrayLike<number>;
  readonly bits: Uint8Array;
  readonly all: boolean;
  /** 1 for a column, 0 for a scalar read at index 0. */
  readonly stride: number;
}

/** An arithmetic operator. */
export type Arithmetic = "add" | "subtract" | "multiply" | "divide";

/** A comparison operator. */
export type Comparison = "eq" | "neq" | "lt" | "le" | "gt" | "ge";

const valid = (o: Operand, i: number): boolean => o.all || Bitmap.get(o.bits, i * o.stride);

const apply = (op: Arithmetic, x: number, y: number): number =>
  op === "add" ? x + y : op === "subtract" ? x - y : op === "multiply" ? x * y : x / y;

const compare = (op: Comparison, x: number, y: number): boolean =>
  op === "eq"
    ? x === y
    : op === "neq"
      ? x !== y
      : op === "lt"
        ? x < y
        : op === "le"
          ? x <= y
          : op === "gt"
            ? x > y
            : x >= y;

/** `a op b` in `f64`, null where either is. */
export const arithmetic = (
  op: Arithmetic,
  a: Operand,
  b: Operand,
  length: number,
): { readonly values: Float64Array; readonly validity: Uint8Array } => {
  const values = new Float64Array(length);
  const validity = Bitmap.make(length);
  for (let i = 0; i < length; i++) {
    if (!valid(a, i) || !valid(b, i)) continue;
    values[i] = apply(op, a.values[i * a.stride], b.values[i * b.stride]);
    Bitmap.set(validity, i);
  }
  return { values, validity };
};

/** `a op b` as `bool`, null where either is. */
export const comparison = (
  op: Comparison,
  a: Operand,
  b: Operand,
  length: number,
): { readonly values: Uint8Array; readonly validity: Uint8Array } => {
  const values = new Uint8Array(length);
  const validity = Bitmap.make(length);
  for (let i = 0; i < length; i++) {
    if (!valid(a, i) || !valid(b, i)) continue;
    values[i] = compare(op, a.values[i * a.stride], b.values[i * b.stride]) ? 1 : 0;
    Bitmap.set(validity, i);
  }
  return { values, validity };
};

/**
 * Kleene `and` / `or`: a null side decides nothing, so `false and null` is
 * false and `true or null` true, while `true and null` is null.
 */
export const logical = (
  op: "and" | "or",
  a: Operand,
  b: Operand,
  length: number,
): { readonly values: Uint8Array; readonly validity: Uint8Array } => {
  const decisive = op === "and" ? 0 : 1;
  const values = new Uint8Array(length);
  const validity = Bitmap.make(length);
  for (let i = 0; i < length; i++) {
    const p = valid(a, i);
    const q = valid(b, i);
    const x = a.values[i * a.stride] !== 0 ? 1 : 0;
    const y = b.values[i * b.stride] !== 0 ? 1 : 0;
    if ((p && x === decisive) || (q && y === decisive)) {
      values[i] = decisive;
      Bitmap.set(validity, i);
    } else if (p && q) {
      values[i] = 1 - decisive;
      Bitmap.set(validity, i);
    }
  }
  return { values, validity };
};

/** `not a`, null where `a` is. */
export const not = (a: Operand, length: number): Uint8Array => {
  const values = new Uint8Array(length);
  for (let i = 0; i < length; i++) values[i] = a.values[i * a.stride] === 0 ? 1 : 0;
  return values;
};

/** Whether each element is null. */
export const isNull = (a: Operand, length: number): Uint8Array => {
  const values = new Uint8Array(length);
  for (let i = 0; i < length; i++) values[i] = valid(a, i) ? 0 : 1;
  return values;
};
