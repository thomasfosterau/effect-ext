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

const valid = (operand: Operand, index: number): boolean =>
  operand.all || Bitmap.get(operand.bits, index * operand.stride);

const apply = (op: Arithmetic, xValue: number, yValue: number): number =>
  op === "add"
    ? xValue + yValue
    : op === "subtract"
      ? xValue - yValue
      : op === "multiply"
        ? xValue * yValue
        : xValue / yValue;

const compare = (op: Comparison, xValue: number, yValue: number): boolean =>
  op === "eq"
    ? xValue === yValue
    : op === "neq"
      ? xValue !== yValue
      : op === "lt"
        ? xValue < yValue
        : op === "le"
          ? xValue <= yValue
          : op === "gt"
            ? xValue > yValue
            : xValue >= yValue;

/** `a op b` in `f64`, null where either is. */
export const arithmetic = (
  op: Arithmetic,
  firstOperand: Operand,
  secondOperand: Operand,
  length: number,
): { readonly values: Float64Array; readonly validity: Uint8Array } => {
  const values = new Float64Array(length);
  const validity = Bitmap.make(length);
  for (let index = 0; index < length; index++) {
    if (!valid(firstOperand, index) || !valid(secondOperand, index)) continue;
    values[index] = apply(
      op,
      firstOperand.values[index * firstOperand.stride],
      secondOperand.values[index * secondOperand.stride],
    );
    Bitmap.set(validity, index);
  }
  return { values, validity };
};

/** `a op b` as `bool`, null where either is. */
export const comparison = (
  op: Comparison,
  firstOperand: Operand,
  secondOperand: Operand,
  length: number,
): { readonly values: Uint8Array; readonly validity: Uint8Array } => {
  const values = new Uint8Array(length);
  const validity = Bitmap.make(length);
  for (let index = 0; index < length; index++) {
    if (!valid(firstOperand, index) || !valid(secondOperand, index)) continue;
    values[index] = compare(
      op,
      firstOperand.values[index * firstOperand.stride],
      secondOperand.values[index * secondOperand.stride],
    )
      ? 1
      : 0;
    Bitmap.set(validity, index);
  }
  return { values, validity };
};

/**
 * Kleene `and` / `or`: a null side decides nothing, so `false and null` is
 * false and `true or null` true, while `true and null` is null.
 */
export const logical = (
  op: "and" | "or",
  firstOperand: Operand,
  secondOperand: Operand,
  length: number,
): { readonly values: Uint8Array; readonly validity: Uint8Array } => {
  const decisive = op === "and" ? 0 : 1;
  const values = new Uint8Array(length);
  const validity = Bitmap.make(length);
  for (let index = 0; index < length; index++) {
    const firstValidFlag = valid(firstOperand, index);
    const secondValidFlag = valid(secondOperand, index);
    const xValue = firstOperand.values[index * firstOperand.stride] !== 0 ? 1 : 0;
    const yValue = secondOperand.values[index * secondOperand.stride] !== 0 ? 1 : 0;
    if ((firstValidFlag && xValue === decisive) || (secondValidFlag && yValue === decisive)) {
      values[index] = decisive;
      Bitmap.set(validity, index);
    } else if (firstValidFlag && secondValidFlag) {
      values[index] = 1 - decisive;
      Bitmap.set(validity, index);
    }
  }
  return { values, validity };
};

/** `not a`, null where `operand` is. */
export const not = (operand: Operand, length: number): Uint8Array => {
  const values = new Uint8Array(length);
  for (let index = 0; index < length; index++)
    values[index] = operand.values[index * operand.stride] === 0 ? 1 : 0;
  return values;
};

/** Whether each element is null. */
export const isNull = (operand: Operand, length: number): Uint8Array => {
  const values = new Uint8Array(length);
  for (let index = 0; index < length; index++) values[index] = valid(operand, index) ? 0 : 1;
  return values;
};
