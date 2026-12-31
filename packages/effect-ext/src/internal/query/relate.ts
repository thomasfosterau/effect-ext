/** The names the URL dialects give `Relate`'s operators: a certainty and a relation as one word. */

import * as String from "effect/String";
import type * as Edtf from "../../Edtf.ts";

export type RelateOp = `${Edtf.Certainty}${Capitalize<Edtf.Relation>}`;

/** The members of a `Relate` node its operator name stands for. */
interface Operator {
  readonly certainty: Edtf.Certainty;
  readonly relation: Edtf.Relation;
}

export const RELATE_OPS = {
  certainlyBefore: { certainty: "certainly", relation: "before" },
  certainlyAfter: { certainty: "certainly", relation: "after" },
  certainlyOverlaps: { certainty: "certainly", relation: "overlaps" },
  certainlyContains: { certainty: "certainly", relation: "contains" },
  certainlyDuring: { certainty: "certainly", relation: "during" },
  certainlyEquals: { certainty: "certainly", relation: "equals" },
  possiblyBefore: { certainty: "possibly", relation: "before" },
  possiblyAfter: { certainty: "possibly", relation: "after" },
  possiblyOverlaps: { certainty: "possibly", relation: "overlaps" },
  possiblyContains: { certainty: "possibly", relation: "contains" },
  possiblyDuring: { certainty: "possibly", relation: "during" },
  possiblyEquals: { certainty: "possibly", relation: "equals" },
} as const satisfies Readonly<Record<RelateOp, Operator>>;

export const relateOp = (node: Operator): RelateOp =>
  `${node.certainty}${String.capitalize(node.relation)}`;

export const isRelateOp = (op: string): op is RelateOp => Object.hasOwn(RELATE_OPS, op);
