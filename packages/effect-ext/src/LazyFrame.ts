/**
 * Lazy `DataFrame` queries in Polars' style: build a plan of scans, filters,
 * selections, derived columns, sorts, group-bys and joins, then `collect`
 * it. `optimize`, which `collect` runs, pushes each filter down to the
 * earliest step that can apply it (through selections, sorts, derived
 * columns, group-by keys and the sides of a join) and prunes every scan to
 * the columns the query reads. `explain` prints a plan.
 *
 * Filters and derived columns are expressions: `col`, literals, arithmetic
 * (in `f64`), comparisons and Kleene `and` / `or`, with nulls propagated.
 * `evaluate` runs one against a frame eagerly.
 *
 * **Experimental**: a prototype, whose API will change once it has been used.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const booths = DataFrame.make({
 *   state: Column.categorical(["VIC", "NSW", "VIC"]),
 *   formal: Column.fromIterable(DType.u32, [1200, 800, 950]),
 *   informal: Column.fromIterable(DType.u32, [40, 60, 20]),
 * })
 * const vic = LazyFrame.select(
 *   LazyFrame.filter(LazyFrame.scan(booths), LazyFrame.eq(LazyFrame.col("state"), "VIC")),
 *   ["formal"],
 * )
 * console.log(LazyFrame.explain(vic))
 * // → SELECT [formal]
 * //     SCAN [state, formal] WHERE (col("state") == "VIC")
 * console.log(LazyFrame.collect(vic).length)
 * // → 2
 * ```
 *
 * @since 0.6.0
 */
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Column from "./Column.ts";
import * as DataFrame from "./DataFrame.ts";
import * as DType from "./DType.ts";
import * as Bitmap from "./internal/dataframe/bitmap.ts";
import * as Kernels from "./internal/dataframe/expr.ts";
import { InvalidArgumentError } from "./Panic.ts";

const panic = (operation: string, reason: string) =>
  new InvalidArgumentError({ operation: `LazyFrame.${operation}`, reason });

// Expressions

/**
 * A literal: a number, a boolean, or a string (compared with a categorical
 * column's categories).
 *
 * @category models
 * @since 0.6.0
 */
export type Literal = number | boolean | string;

/**
 * A binary operator.
 *
 * @category models
 * @since 0.6.0
 */
export type Operator = Kernels.Arithmetic | Kernels.Comparison | "and" | "or";

/**
 * An expression over a frame's columns.
 *
 * @category models
 * @since 0.6.0
 */
export type Expr =
  | { readonly _tag: "Col"; readonly name: string }
  | { readonly _tag: "Lit"; readonly value: Literal }
  | {
      readonly _tag: "Binary";
      readonly op: Operator;
      readonly left: Expr;
      readonly right: Expr;
    }
  | { readonly _tag: "Unary"; readonly op: "not" | "isNull"; readonly expr: Expr };

/**
 * An expression, or a literal standing for itself.
 *
 * @category models
 * @since 0.6.0
 */
export type Input = Expr | Literal;

const isExpr = (input: Input): input is Expr => Predicate.isObject(input);

const toExpr = (input: Input): Expr => (isExpr(input) ? input : { _tag: "Lit", value: input });

/**
 * The column named `name`.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.col("votes")))
 * // → col("votes")
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const col = (name: string): Expr => ({ _tag: "Col", name });

/**
 * A literal.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.lit("VIC")))
 * // → "VIC"
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const lit = (value: Literal): Expr => ({ _tag: "Lit", value });

const binary =
  (op: Operator) =>
  (left: Input, right: Input): Expr => ({
    _tag: "Binary",
    op,
    left: toExpr(left),
    right: toExpr(right),
  });

/**
 * `left + right`, in `f64`.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.add(LazyFrame.col("formal"), LazyFrame.col("informal"))))
 * // → (col("formal") + col("informal"))
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const add: (left: Input, right: Input) => Expr = binary("add");

/**
 * `left - right`, in `f64`.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.subtract(LazyFrame.col("alp"), LazyFrame.col("lib"))))
 * // → (col("alp") - col("lib"))
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const subtract: (left: Input, right: Input) => Expr = binary("subtract");

/**
 * `left * right`, in `f64`.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.multiply(LazyFrame.col("share"), 100)))
 * // → (col("share") * 100)
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const multiply: (left: Input, right: Input) => Expr = binary("multiply");

/**
 * `left / right`, in `f64` (dividing by zero gives an infinity or NaN).
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.divide(LazyFrame.col("formal"), LazyFrame.col("enrolled"))))
 * // → (col("formal") / col("enrolled"))
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const divide: (left: Input, right: Input) => Expr = binary("divide");

/**
 * `left == right`. A categorical compares by category.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.eq(LazyFrame.col("state"), "VIC")))
 * // → (col("state") == "VIC")
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const eq: (left: Input, right: Input) => Expr = binary("eq");

/**
 * `left != right`.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.neq(LazyFrame.col("state"), "VIC")))
 * // → (col("state") != "VIC")
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const neq: (left: Input, right: Input) => Expr = binary("neq");

/**
 * `left < right`. A categorical orders by category order, against one of
 * its categories.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.lt(LazyFrame.col("age"), 18)))
 * // → (col("age") < 18)
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const lt: (left: Input, right: Input) => Expr = binary("lt");

/**
 * `left <= right`.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.le(LazyFrame.col("age"), 18)))
 * // → (col("age") <= 18)
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const le: (left: Input, right: Input) => Expr = binary("le");

/**
 * `left > right`.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.gt(LazyFrame.col("age"), 65)))
 * // → (col("age") > 65)
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const gt: (left: Input, right: Input) => Expr = binary("gt");

/**
 * `left >= right`.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.ge(LazyFrame.col("age"), 65)))
 * // → (col("age") >= 65)
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const ge: (left: Input, right: Input) => Expr = binary("ge");

/**
 * Kleene `and`: false if either side is false, null if neither is and one is
 * null.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.and(LazyFrame.col("a"), false)))
 * // → (col("a") and false)
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const and: (left: Input, right: Input) => Expr = binary("and");

/**
 * Kleene `or`: true if either side is true, null if neither is and one is
 * null.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.or(LazyFrame.col("a"), LazyFrame.col("b"))))
 * // → (col("a") or col("b"))
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const or: (left: Input, right: Input) => Expr = binary("or");

/**
 * `not expr`, null where `expr` is.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.not(LazyFrame.col("won"))))
 * // → not col("won")
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const not = (expr: Input): Expr => ({ _tag: "Unary", op: "not", expr: toExpr(expr) });

/**
 * Whether `expr` is null, never null itself.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.isNull(LazyFrame.col("votes"))))
 * // → is_null col("votes")
 * ```
 *
 * @category expressions
 * @since 0.6.0
 */
export const isNull = (expr: Input): Expr => ({
  _tag: "Unary",
  op: "isNull",
  expr: toExpr(expr),
});

const symbols: Readonly<Record<Operator, string>> = {
  add: "+",
  subtract: "-",
  multiply: "*",
  divide: "/",
  eq: "==",
  neq: "!=",
  lt: "<",
  le: "<=",
  gt: ">",
  ge: ">=",
  and: "and",
  or: "or",
};

const quote = (text: string): string => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/**
 * An expression as text, as `explain` prints it.
 *
 * @example
 * ```ts
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * console.log(LazyFrame.format(LazyFrame.and(LazyFrame.gt(LazyFrame.col("x"), 1), LazyFrame.isNull(LazyFrame.col("y")))))
 * // → ((col("x") > 1) and is_null col("y"))
 * ```
 *
 * @category formatting
 * @since 0.6.0
 */
export const format = (expr: Expr): string =>
  Match.valueTags(expr, {
    Col: ({ name }) => `col(${quote(name)})`,
    Lit: ({ value }) => (Predicate.isString(value) ? quote(value) : String(value)),
    Binary: ({ op, left, right }) => `(${format(left)} ${symbols[op]} ${format(right)})`,
    Unary: ({ op, expr: inner }) => `${op === "not" ? "not" : "is_null"} ${format(inner)}`,
  });

/** The columns an expression reads. */
const refs = (expr: Expr): ReadonlyArray<string> =>
  Match.valueTags(expr, {
    Col: ({ name }) => [name],
    Lit: () => [],
    Binary: ({ left, right }) => Array.dedupe([...refs(left), ...refs(right)]),
    Unary: ({ expr: inner }) => refs(inner),
  });

// Evaluation

type Value =
  | { readonly _tag: "Column"; readonly column: Column.Column }
  | { readonly _tag: "Scalar"; readonly value: Literal };

const scalarOperand = (value: number): Kernels.Operand => ({
  values: [value],
  bits: Bitmap.make(0),
  all: true,
  stride: 0,
});

const columnOperand = (column: Column.Column): Kernels.Operand => {
  const { bits, all } = Bitmap.read(column.validity);
  return {
    values: Predicate.isTagged(column, "Categorical") ? column.codes : column.values,
    bits,
    all,
    stride: 1,
  };
};

const numeric = (innerValue: Value, op: Operator): Kernels.Operand =>
  Match.valueTags(innerValue, {
    Scalar: ({ value }) => {
      if (Predicate.isString(value))
        throw panic("evaluate", `${op} needs numbers, not ${quote(value)}`);
      return scalarOperand(Number(value));
    },
    Column: ({ column }) => {
      if (Predicate.isTagged(column, "Categorical")) {
        throw panic("evaluate", `${op} needs numbers, not a categorical column`);
      }
      return columnOperand(column);
    },
  });

const ordering = (op: Kernels.Comparison): boolean => op !== "eq" && op !== "neq";

/** The operands of a comparison with a categorical side, as category codes. */
const categoricalOperands = (
  op: Kernels.Comparison,
  categorical: Column.Categorical,
  other: Value,
): Kernels.Operand =>
  Match.valueTags(other, {
    Scalar: ({ value }) => {
      const code = Predicate.isString(value) ? categorical.categories.indexOf(value) : -1;
      if (!Predicate.isString(value) || (code < 0 && ordering(op))) {
        throw panic(
          "evaluate",
          `a categorical column compares with one of its categories, not ${String(value)}`,
        );
      }
      return scalarOperand(code);
    },
    Column: ({ column }) => {
      if (!Predicate.isTagged(column, "Categorical")) {
        throw panic("evaluate", "a categorical column compares with a categorical or a string");
      }
      if (
        ordering(op) &&
        !(
          categorical.categories.length === column.categories.length &&
          Array.every(
            categorical.categories,
            (cat, position) => cat === column.categories[position],
          )
        )
      ) {
        throw panic(
          "evaluate",
          "categorical columns order against each other only with one list of categories",
        );
      }
      const index = Record.fromEntries(
        Array.map(categorical.categories, (cat, position) => [cat, position] as const),
      );
      const remap = Int32Array.from(column.categories, (cat) =>
        Record.get(index, cat).pipe(Option.getOrElse(() => -1)),
      );
      return {
        ...columnOperand(column),
        values: Int32Array.from(column.codes, (code) => remap[code] ?? -1),
      };
    },
  });

const toColumn = (innerValue: Value, length: number): Column.Column =>
  Match.valueTags(innerValue, {
    Column: ({ column }) => column,
    Scalar: ({ value }) =>
      Predicate.isString(value)
        ? Column.fromCodes([value], new Int32Array(length))
        : Predicate.isBoolean(value)
          ? Column.fromArray(DType.bool, new Uint8Array(length).fill(value ? 1 : 0))
          : Column.fromArray(DType.f64, new Float64Array(length).fill(value)),
  });

const bools = (out: { readonly values: Uint8Array; readonly validity?: Uint8Array }): Value => ({
  _tag: "Column",
  column: Column.fromArray(DType.bool, out.values, out),
});

const isCategorical = (
  value: Value,
): value is { readonly _tag: "Column"; readonly column: Column.Categorical } =>
  Predicate.isTagged(value, "Column") && Predicate.isTagged(value.column, "Categorical");

const isTextual = (value: Value): boolean =>
  isCategorical(value) || (Predicate.isTagged(value, "Scalar") && Predicate.isString(value.value));

const compareValues = (
  op: Kernels.Comparison,
  firstValue: Value,
  secondValue: Value,
  length: number,
): Value => {
  if (isCategorical(firstValue))
    return bools(
      Kernels.comparison(
        op,
        columnOperand(firstValue.column),
        categoricalOperands(op, firstValue.column, secondValue),
        length,
      ),
    );
  if (isCategorical(secondValue))
    return bools(
      Kernels.comparison(
        op,
        categoricalOperands(op, secondValue.column, firstValue),
        columnOperand(secondValue.column),
        length,
      ),
    );
  if (isTextual(firstValue) || isTextual(secondValue))
    throw panic("evaluate", `${op} compares numbers with numbers, and categories with strings`);
  return bools(Kernels.comparison(op, numeric(firstValue, op), numeric(secondValue, op), length));
};

const binaryValue = (op: Operator, firstValue: Value, secondValue: Value, length: number): Value =>
  Match.value(op).pipe(
    Match.whenOr("add", "subtract", "multiply", "divide", (arith) => {
      const out = Kernels.arithmetic(
        arith,
        numeric(firstValue, op),
        numeric(secondValue, op),
        length,
      );
      return {
        _tag: "Column" as const,
        column: Column.fromArray(DType.f64, out.values, { validity: out.validity }),
      };
    }),
    Match.whenOr("and", "or", (logic) =>
      bools(Kernels.logical(logic, numeric(firstValue, op), numeric(secondValue, op), length)),
    ),
    Match.orElse((comparison) => compareValues(comparison, firstValue, secondValue, length)),
  );

const evaluateValue = (self: DataFrame.DataFrame, expr: Expr): Value =>
  Match.valueTags(expr, {
    Col: ({ name }) => ({ _tag: "Column" as const, column: DataFrame.column(self, name) }),
    Lit: ({ value }) => ({ _tag: "Scalar" as const, value }),
    Binary: ({ op, left, right }) =>
      binaryValue(op, evaluateValue(self, left), evaluateValue(self, right), self.length),
    Unary: ({ op, expr: inner }) => {
      const value = evaluateValue(self, inner);
      if (op === "isNull") {
        return bools({
          values: Kernels.isNull(
            Predicate.isTagged(value, "Column") ? columnOperand(value.column) : scalarOperand(0),
            self.length,
          ),
        });
      }
      const operand = numeric(value, "and");
      const validity = Bitmap.make(self.length);
      Kernels.isNull(operand, self.length).forEach((null_, index) => {
        if (null_ === 0) Bitmap.set(validity, index);
      });
      return bools({ values: Kernels.not(operand, self.length), validity });
    },
  });

/**
 * An expression's value on every row of a frame, as a column: `f64` for
 * arithmetic, `bool` for comparisons and logic.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ formal: Column.fromIterable(DType.u32, [90, 80]), informal: Column.fromIterable(DType.u32, [10, 20]) })
 * const total = LazyFrame.evaluate(df, LazyFrame.add(LazyFrame.col("formal"), LazyFrame.col("informal")))
 * console.log(Array.getSomes(Column.toArray(total)))
 * // → [ 100, 100 ]
 * ```
 *
 * @category evaluation
 * @since 0.6.0
 */
export const evaluate = (self: DataFrame.DataFrame, expr: Expr): Column.Column =>
  toColumn(evaluateValue(self, expr), self.length);

// Plans

/**
 * A step of a query plan. A `Scan` reads a frame, optionally only some of
 * its `columns` and only the rows a `predicate` keeps (as `optimize` leaves
 * it).
 *
 * @category models
 * @since 0.6.0
 */
export type Plan =
  | {
      readonly _tag: "Scan";
      readonly frame: DataFrame.DataFrame;
      readonly columns: Option.Option<ReadonlyArray<string>>;
      readonly predicate: Option.Option<Expr>;
    }
  | { readonly _tag: "Select"; readonly input: Plan; readonly names: ReadonlyArray<string> }
  | {
      readonly _tag: "WithColumn";
      readonly input: Plan;
      readonly name: string;
      readonly expr: Expr;
    }
  | { readonly _tag: "Filter"; readonly input: Plan; readonly predicate: Expr }
  | {
      readonly _tag: "Sort";
      readonly input: Plan;
      readonly by: ReadonlyArray<DataFrame.SortKey>;
    }
  | {
      readonly _tag: "GroupBy";
      readonly input: Plan;
      readonly keys: ReadonlyArray<string>;
      readonly aggregations: Readonly<Record<string, DataFrame.Aggregation>>;
      readonly nullKeys: "drop" | "keep";
    }
  | {
      readonly _tag: "Join";
      readonly left: Plan;
      readonly right: Plan;
      readonly on: ReadonlyArray<string>;
      readonly how: "inner" | "left" | "full";
      readonly suffix: string;
    };

/**
 * A lazy query: its plan, and the columns it yields.
 *
 * @category models
 * @since 0.6.0
 */
export interface LazyFrame {
  readonly plan: Plan;
  readonly names: ReadonlyArray<string>;
}

/** The right side's columns other than the keys, with their names in the output. */
const rightRest = (
  left: ReadonlyArray<string>,
  right: ReadonlyArray<string>,
  on: ReadonlyArray<string>,
  suffix: string,
): ReadonlyArray<readonly [output: string, source: string]> =>
  Array.map(
    Array.filter(right, (name) => !on.includes(name)),
    (name) => [left.includes(name) ? `${name}${suffix}` : name, name] as const,
  );

const namesOf = (plan: Plan): ReadonlyArray<string> =>
  Match.valueTags(plan, {
    Scan: ({ frame, columns }) => Option.getOrElse(columns, () => frame.names),
    Select: ({ names }) => names,
    WithColumn: ({ input, name }) => {
      const before = namesOf(input);
      return before.includes(name) ? before : [...before, name];
    },
    Filter: ({ input }) => namesOf(input),
    Sort: ({ input }) => namesOf(input),
    GroupBy: ({ keys, aggregations }) => [...keys, ...Record.keys(aggregations)],
    Join: ({ left, right, on, suffix }) => {
      const namesOfResult = namesOf(left);
      return [
        ...on,
        ...Array.filter(namesOfResult, (name) => !on.includes(name)),
        ...Array.map(rightRest(namesOfResult, namesOf(right), on, suffix), ([output]) => output),
      ];
    },
  });

const make = (plan: Plan): LazyFrame => ({ plan, names: namesOf(plan) });

const needs = (self: LazyFrame, operation: string, names: ReadonlyArray<string>): void => {
  const missing = Array.filter(names, (name) => !self.names.includes(name));
  if (Array.isReadonlyArrayNonEmpty(missing)) {
    throw panic(
      operation,
      `no column ${missing.join(", ")}; the columns are ${self.names.join(", ")}`,
    );
  }
};

/**
 * A query reading `frame`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const lf = LazyFrame.scan(DataFrame.make({ x: Column.fromIterable(DType.f64, [1]) }))
 * console.log(lf.names)
 * // → [ 'x' ]
 * ```
 *
 * @category constructors
 * @since 0.6.0
 */
export const scan = (frame: DataFrame.DataFrame): LazyFrame =>
  make({ _tag: "Scan", frame, columns: Option.none(), predicate: Option.none() });

/**
 * The columns named `names`, in that order.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1]), y: Column.fromIterable(DType.f64, [2]) })
 * console.log(LazyFrame.select(LazyFrame.scan(df), ["y"]).names)
 * // → [ 'y' ]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const select = (self: LazyFrame, names: ReadonlyArray<string>): LazyFrame => {
  needs(self, "select", names);
  return make({ _tag: "Select", input: self.plan, names });
};

/**
 * Adds (or replaces) the column `name` with an expression's value.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1]) })
 * console.log(LazyFrame.withColumn(LazyFrame.scan(df), "y", LazyFrame.multiply(LazyFrame.col("x"), 2)).names)
 * // → [ 'x', 'y' ]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const withColumn = (self: LazyFrame, name: string, expr: Expr): LazyFrame => {
  needs(self, "withColumn", refs(expr));
  return make({ _tag: "WithColumn", input: self.plan, name, expr });
};

/**
 * The rows where a `bool` expression is true (not false or null).
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1, 5, 9]) })
 * console.log(LazyFrame.collect(LazyFrame.filter(LazyFrame.scan(df), LazyFrame.gt(LazyFrame.col("x"), 2))).length)
 * // → 2
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const filter = (self: LazyFrame, predicate: Expr): LazyFrame => {
  needs(self, "filter", refs(predicate));
  return make({ _tag: "Filter", input: self.plan, predicate });
};

/**
 * The rows sorted as `DataFrame.sortBy`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [2, 1]) })
 * console.log(LazyFrame.explain(LazyFrame.sortBy(LazyFrame.scan(df), [{ column: "x", descending: true }])))
 * // → SORT [x desc]
 * //     SCAN [x]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const sortBy = (
  self: LazyFrame,
  by: ReadonlyArray<string | DataFrame.SortKey>,
): LazyFrame => {
  const keys = Array.map(by, (key) => (Predicate.isString(key) ? { column: key } : key));
  needs(
    self,
    "sortBy",
    Array.map(keys, (key) => key.column),
  );
  return make({ _tag: "Sort", input: self.plan, by: keys });
};

/**
 * One row per group of `keys`, as `DataFrame.groupBy`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ g: Column.categorical(["a", "b", "a"]), x: Column.fromIterable(DType.f64, [1, 2, 3]) })
 * console.log(LazyFrame.groupBy(LazyFrame.scan(df), ["g"], { total: DataFrame.sum("x") }).names)
 * // → [ 'g', 'total' ]
 * ```
 *
 * @category grouping
 * @since 0.6.0
 */
export const groupBy = (
  self: LazyFrame,
  keys: ReadonlyArray<string>,
  aggregations: Readonly<Record<string, DataFrame.Aggregation>>,
  options?: { readonly nullKeys?: "drop" | "keep" },
): LazyFrame => {
  needs(self, "groupBy", [
    ...keys,
    ...Array.getSomes(Array.map(Record.values(aggregations), (spec) => spec.column)),
  ]);
  return make({
    _tag: "GroupBy",
    input: self.plan,
    keys,
    aggregations,
    nullKeys: options?.nullKeys ?? "drop",
  });
};

/**
 * A hash join with another query, as `DataFrame.join`.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const a = DataFrame.make({ k: Column.fromIterable(DType.i32, [1, 2]), x: Column.fromIterable(DType.f64, [1, 2]) })
 * const b = DataFrame.make({ k: Column.fromIterable(DType.i32, [2]), x: Column.fromIterable(DType.f64, [20]) })
 * console.log(LazyFrame.join(LazyFrame.scan(a), LazyFrame.scan(b), { on: ["k"] }).names)
 * // → [ 'k', 'x', 'x_right' ]
 * ```
 *
 * @category combinators
 * @since 0.6.0
 */
export const join = (
  self: LazyFrame,
  right: LazyFrame,
  options: {
    readonly on: ReadonlyArray<string>;
    readonly how?: "inner" | "left" | "full";
    readonly suffix?: string;
  },
): LazyFrame => {
  needs(self, "join", options.on);
  needs(right, "join", options.on);
  return make({
    _tag: "Join",
    left: self.plan,
    right: right.plan,
    on: options.on,
    how: options.how ?? "inner",
    suffix: options.suffix ?? "_right",
  });
};

// Optimisation

const conjuncts = (expr: Expr): ReadonlyArray<Expr> =>
  Predicate.isTagged(expr, "Binary") && expr.op === "and"
    ? [...conjuncts(expr.left), ...conjuncts(expr.right)]
    : [expr];

const allOf = (predicates: ReadonlyArray<Expr>): Option.Option<Expr> =>
  Array.match(predicates, {
    onEmpty: () => Option.none(),
    onNonEmpty: (ps) =>
      Option.some(Array.reduce(Array.tailNonEmpty(ps), Array.headNonEmpty(ps), and)),
  });

const filtered = (input: Plan, predicates: ReadonlyArray<Expr>): Plan =>
  Option.match(allOf(predicates), {
    onNone: () => input,
    onSome: (predicate) => ({ _tag: "Filter", input, predicate }),
  });

/** `[kept, rest]`: the elements `f` keeps, and the others. */
const split = <A>(
  items: ReadonlyArray<A>,
  transform: (a: A) => boolean,
): readonly [ReadonlyArray<A>, ReadonlyArray<A>] => [
  Array.filter(items, transform),
  Array.filter(items, (item) => !transform(item)),
];

const within = (expr: Expr, names: ReadonlyArray<string>): boolean =>
  Array.every(refs(expr), (name) => names.includes(name));

const rename = (expr: Expr, names: Readonly<Record<string, string>>): Expr =>
  Match.valueTags(expr, {
    Col: ({ name }) => col(Option.getOrElse(Record.get(names, name), () => name)),
    Lit: (left) => left,
    Binary: (other) => ({
      ...other,
      left: rename(other.left, names),
      right: rename(other.right, names),
    }),
    Unary: (unary) => ({ ...unary, expr: rename(unary.expr, names) }),
  });

/** `plan` with `predicates` applied as early as each allows. */
const pushDown = (plan: Plan, predicates: ReadonlyArray<Expr>): Plan =>
  Match.valueTags(plan, {
    Scan: (step) => ({
      ...step,
      predicate: allOf([...Option.toArray(step.predicate), ...predicates]),
    }),
    Select: (step) => ({ ...step, input: pushDown(step.input, predicates) }),
    Filter: ({ input, predicate }) => pushDown(input, [...predicates, ...conjuncts(predicate)]),
    Sort: (sort) => ({ ...sort, input: pushDown(sort.input, predicates) }),
    WithColumn: (step) => {
      const [stay, go] = split(predicates, (expr) => refs(expr).includes(step.name));
      return filtered({ ...step, input: pushDown(step.input, go) }, stay);
    },
    GroupBy: (step) => {
      const [go, stay] = split(predicates, (expr) => within(expr, step.keys));
      return filtered({ ...step, input: pushDown(step.input, go) }, stay);
    },
    Join: (step) => pushIntoJoin(step, predicates),
  });

const pushIntoJoin = (
  step: Extract<Plan, { readonly _tag: "Join" }>,
  predicates: ReadonlyArray<Expr>,
): Plan => {
  const leftNames = namesOf(step.left);
  const rest = rightRest(leftNames, namesOf(step.right), step.on, step.suffix);
  const leftOwn = Array.filter(leftNames, (name) => !step.on.includes(name));
  const rightOwn = Array.map(rest, ([output]) => output);
  const toRight = Record.fromEntries(rest);
  const inner = step.how === "inner";
  const left: Array<Expr> = [];
  const right: Array<Expr> = [];
  const stay: Array<Expr> = [];
  predicates.forEach((predicate) => {
    if (step.how !== "full" && within(predicate, step.on)) {
      left.push(predicate);
      if (inner) right.push(predicate);
    } else if (step.how !== "full" && within(predicate, [...step.on, ...leftOwn]))
      left.push(predicate);
    else if (inner && within(predicate, [...step.on, ...rightOwn]))
      right.push(rename(predicate, toRight));
    else stay.push(predicate);
  });
  return filtered(
    { ...step, left: pushDown(step.left, left), right: pushDown(step.right, right) },
    stay,
  );
};

/** In `names`' order, the names also in `wanted`. */
const keep = (names: ReadonlyArray<string>, wanted: ReadonlyArray<string>) =>
  Array.filter(names, (name) => wanted.includes(name));

/** `plan` yielding exactly `needed` (a subset of its columns), in its order. */
const prune = (plan: Plan, needed: ReadonlyArray<string>): Plan => {
  const pruned = pruneStep(plan, needed);
  const names = namesOf(pruned);
  const wanted = keep(namesOf(plan), needed);
  return names.length === wanted.length &&
    Array.every(names, (name, index) => name === wanted[index])
    ? pruned
    : { _tag: "Select", input: pruned, names: wanted };
};

const pruneStep = (plan: Plan, needed: ReadonlyArray<string>): Plan =>
  Match.valueTags(plan, {
    Scan: (step) => ({ ...step, columns: Option.some(keep(namesOf(step), needed)) }),
    Select: ({ input, names }) => prune(input, keep(names, needed)),
    WithColumn: (step) =>
      needed.includes(step.name)
        ? {
            ...step,
            input: prune(
              step.input,
              keep(namesOf(step.input), [
                ...Array.filter(needed, (name) => name !== step.name),
                ...refs(step.expr),
              ]),
            ),
          }
        : prune(step.input, needed),
    Filter: (step) => ({
      ...step,
      input: prune(step.input, keep(namesOf(step.input), [...needed, ...refs(step.predicate)])),
    }),
    Sort: (step) => ({
      ...step,
      input: prune(
        step.input,
        keep(namesOf(step.input), [...needed, ...Array.map(step.by, (key) => key.column)]),
      ),
    }),
    GroupBy: (step) => {
      const aggregations = Record.filter(step.aggregations, (_, name) => needed.includes(name));
      const sources = Array.getSomes(Array.map(Record.values(aggregations), (spec) => spec.column));
      return {
        ...step,
        aggregations,
        input: prune(step.input, keep(namesOf(step.input), [...step.keys, ...sources])),
      };
    },
    Join: (step) => {
      const leftNames = namesOf(step.left);
      const rest = rightRest(leftNames, namesOf(step.right), step.on, step.suffix);
      const rightNeeded = Array.filter(rest, ([output]) => needed.includes(output));
      // A left column a needed right column is renamed against stays, so the name holds.
      const clashes = Array.filter(rightNeeded, ([output, source]) => output !== source);
      return {
        ...step,
        left: prune(
          step.left,
          keep(leftNames, [...step.on, ...needed, ...Array.map(clashes, ([, source]) => source)]),
        ),
        right: prune(
          step.right,
          keep(namesOf(step.right), [
            ...step.on,
            ...Array.map(rightNeeded, ([, source]) => source),
          ]),
        ),
      };
    },
  });

/**
 * The query with its filters pushed down and its scans pruned to the
 * columns it reads. It yields the same frame.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1]), y: Column.fromIterable(DType.f64, [2]) })
 * const lf = LazyFrame.filter(LazyFrame.sortBy(LazyFrame.scan(df), ["x"]), LazyFrame.gt(LazyFrame.col("y"), 0))
 * console.log(LazyFrame.explain(lf, { optimized: false }))
 * // → FILTER (col("y") > 0)
 * //     SORT [x]
 * //       SCAN [x, y]
 * console.log(LazyFrame.explain(lf))
 * // → SORT [x]
 * //     SCAN [x, y] WHERE (col("y") > 0)
 * ```
 *
 * @category optimisation
 * @since 0.6.0
 */
export const optimize = (self: LazyFrame): LazyFrame =>
  make(prune(pushDown(self.plan, []), self.names));

const describe = (plan: Plan): string =>
  Match.valueTags(plan, {
    Scan: (step) =>
      `SCAN [${namesOf(step).join(", ")}]${Option.match(step.predicate, {
        onNone: () => "",
        onSome: (expr) => ` WHERE ${format(expr)}`,
      })}`,
    Select: ({ names }) => `SELECT [${names.join(", ")}]`,
    WithColumn: ({ name, expr }) => `WITH ${name} = ${format(expr)}`,
    Filter: ({ predicate }) => `FILTER ${format(predicate)}`,
    Sort: ({ by }) =>
      `SORT [${Array.map(by, (key) => `${key.column}${key.descending === true ? " desc" : ""}`).join(", ")}]`,
    GroupBy: ({ keys, aggregations }) =>
      `GROUP BY [${keys.join(", ")}] AGGREGATE [${Array.map(
        Record.toEntries(aggregations),
        ([name, spec]) => `${name} = ${spec.op}(${Option.getOrElse(spec.column, () => "")})`,
      ).join(", ")}]`,
    Join: ({ how, on }) => `${how.toUpperCase()} JOIN ON [${on.join(", ")}]`,
  });

const children = (plan: Plan): ReadonlyArray<Plan> =>
  Match.valueTags(plan, {
    Scan: () => [],
    Select: ({ input }) => [input],
    WithColumn: ({ input }) => [input],
    Filter: ({ input }) => [input],
    Sort: ({ input }) => [input],
    GroupBy: ({ input }) => [input],
    Join: ({ left, right }) => [left, right],
  });

const lines = (plan: Plan, depth: number): ReadonlyArray<string> => [
  `${"  ".repeat(depth)}${describe(plan)}`,
  ...Array.flatMap(children(plan), (child) => lines(child, depth + 1)),
];

/**
 * The plan as indented text, one step per line with its inputs below it,
 * optimised unless `optimized` is false.
 *
 * @example
 * ```ts
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [1]), y: Column.fromIterable(DType.f64, [2]) })
 * console.log(LazyFrame.explain(LazyFrame.select(LazyFrame.scan(df), ["y"])))
 * // → SCAN [y]
 * ```
 *
 * @category formatting
 * @since 0.6.0
 */
export const explain = (self: LazyFrame, options?: { readonly optimized?: boolean }): string =>
  lines((options?.optimized === false ? self : optimize(self)).plan, 0).join("\n");

const run = (plan: Plan): DataFrame.DataFrame =>
  Match.valueTags(plan, {
    Scan: ({ frame, columns, predicate }) => {
      const kept = Option.match(predicate, {
        onNone: () => frame,
        onSome: (expr) => DataFrame.filter(frame, evaluate(frame, expr)),
      });
      return Option.match(columns, {
        onNone: () => kept,
        onSome: (names) => DataFrame.select(kept, names),
      });
    },
    Select: ({ input, names }) => DataFrame.select(run(input), names),
    WithColumn: ({ input, name, expr }) => {
      const frame = run(input);
      return DataFrame.withColumn(frame, name, evaluate(frame, expr));
    },
    Filter: ({ input, predicate }) => {
      const frame = run(input);
      return DataFrame.filter(frame, evaluate(frame, predicate));
    },
    Sort: ({ input, by }) => DataFrame.sortBy(run(input), by),
    GroupBy: ({ input, keys, aggregations, nullKeys }) =>
      DataFrame.groupBy(run(input), keys, aggregations, { nullKeys }),
    Join: ({ left, right, on, how, suffix }) =>
      DataFrame.join(run(left), run(right), { on, how, suffix }),
  });

/**
 * Runs the optimised query.
 *
 * @example
 * ```ts
 * import { Array } from "effect"
 * import * as Column from "@thomasfosterau/effect-ext/Column"
 * import * as DataFrame from "@thomasfosterau/effect-ext/DataFrame"
 * import * as DType from "@thomasfosterau/effect-ext/DType"
 * import * as LazyFrame from "@thomasfosterau/effect-ext/LazyFrame"
 *
 * const df = DataFrame.make({ x: Column.fromIterable(DType.f64, [3, 1, 2]) })
 * const lf = LazyFrame.sortBy(LazyFrame.filter(LazyFrame.scan(df), LazyFrame.ge(LazyFrame.col("x"), 2)), ["x"])
 * console.log(Array.getSomes(Column.toArray(DataFrame.column(LazyFrame.collect(lf), "x"))))
 * // → [ 2, 3 ]
 * ```
 *
 * @category execution
 * @since 0.6.0
 */
export const collect = (
  self: LazyFrame,
  options?: { readonly optimized?: boolean },
): DataFrame.DataFrame => run((options?.optimized === false ? self : optimize(self)).plan);
