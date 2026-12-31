/**
 * The plain text of a DOM subtree, built the way effect-richtext builds a
 * document's (`textBetween` with a `"\n"` block separator and leaf text), and
 * the map between its UTF-16 indices and DOM boundary points. The walks are
 * plain loops: they run once per anchor over every node of the root.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";

/** A text node and the span of the root's text it supplies (UTF-16 indices). */
export interface Segment {
  readonly node: Text;
  readonly start: number;
  readonly end: number;
}

/** A root's plain text and the text nodes it came from, in document order. */
export interface TextModel {
  readonly document: Document;
  readonly text: string;
  readonly segments: ReadonlyArray<Segment>;
}

const BLOCK =
  /^(?:ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DETAILS|DIALOG|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HGROUP|HR|LI|MAIN|MENU|NAV|OL|P|PRE|SECTION|SUMMARY|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/;
const UNRENDERED = /^(?:SCRIPT|STYLE|TEMPLATE|NOSCRIPT|HEAD|TITLE|IFRAME|OBJECT)$/;
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const isElement = (node: Node): node is Element => node.nodeType === ELEMENT_NODE;
const isText = (node: Node): node is Text => node.nodeType === TEXT_NODE;

/** Whether `element` is a block, which the text separates from its neighbours. */
const isBlock = (element: Element): boolean => BLOCK.test(element.tagName.toUpperCase());

/** Whether nothing inside `element` is rendered text. */
const isUnrendered = (element: Element): boolean =>
  UNRENDERED.test(element.tagName.toUpperCase()) || element.hasAttribute("hidden");

const separatesBlocks = (node: Option.Option<Node>): boolean =>
  Option.match(node, {
    onNone: () => true,
    onSome: (sibling) => isElement(sibling) && (isBlock(sibling) || isUnrendered(sibling)),
  });

/**
 * Whitespace between blocks (the indentation of the markup) is not text a
 * reader sees, nor text an editor's document holds.
 */
const isLayoutWhitespace = (node: Text): boolean =>
  /^\s*$/.test(node.data) &&
  separatesBlocks(Option.fromNullOr(node.previousSibling)) &&
  separatesBlocks(Option.fromNullOr(node.nextSibling));

/** Builds the plain text of `root`'s subtree. */
export const textModel = (root: Element): TextModel => {
  const parts: Array<string> = [];
  const segments: Array<Segment> = [];
  let length = 0;
  let pendingBreak = false;
  const push = (text: string): void => {
    parts.push(text);
    length += text.length;
  };
  const flush = (): void => {
    if (pendingBreak && length > 0) push("\n");
    pendingBreak = false;
  };
  const visitText = (node: Text): void => {
    if (String.isEmpty(node.data) || isLayoutWhitespace(node)) return;
    flush();
    segments.push({ node, start: length, end: length + node.data.length });
    push(node.data);
  };
  const visitElement = (node: Element): void => {
    if (node.tagName.toUpperCase() === "BR") {
      flush();
      push("\n");
      return;
    }
    const block = node !== root && isBlock(node);
    if (block) pendingBreak = true;
    for (let child = node.firstChild; child !== null; child = child.nextSibling) visit(child);
    if (block) pendingBreak = true;
  };
  const visit = (node: Node): void => {
    if (isText(node)) visitText(node);
    else if (isElement(node) && (node === root || !isUnrendered(node))) visitElement(node);
  };
  visit(root);
  return { document: root.ownerDocument, text: parts.join(""), segments };
};

/**
 * The index in `model.text` of a boundary point. A point between text
 * nodes counts from the next text (`"start"`) or the end of the previous
 * one (`"end"`), so a range never takes in a separator it does not cross.
 */
export const indexOfPoint = (
  model: TextModel,
  container: Node,
  offset: number,
  side: "start" | "end",
): number => {
  const probe = model.document.createRange();
  probe.setStart(container, offset);
  probe.collapse(true);
  const within = (segment: Segment): number =>
    segment.start + Math.min(offset, segment.node.length);
  return side === "start"
    ? Option.match(
        Array.findFirst(
          model.segments,
          (segment) =>
            segment.node === container ||
            probe.comparePoint(segment.node, segment.node.length) >= 0,
        ),
        {
          onNone: () => model.text.length,
          onSome: (segment) => (segment.node === container ? within(segment) : segment.start),
        },
      )
    : Option.match(
        Array.findLast(
          model.segments,
          (segment) => segment.node === container || probe.comparePoint(segment.node, 0) <= 0,
        ),
        {
          onNone: () => 0,
          onSome: (segment) => (segment.node === container ? within(segment) : segment.end),
        },
      );
};

/** The boundary point at index `index` of `model.text`, preferring text on `side`. */
export const pointOfIndex = (
  model: TextModel,
  index: number,
  side: "start" | "end",
): Option.Option<readonly [Node, number]> =>
  side === "start"
    ? Option.orElse(
        Option.map(
          Array.findFirst(model.segments, (segment) => index < segment.end),
          (segment) => [segment.node, Math.max(0, index - segment.start)] as const,
        ),
        () =>
          Option.map(Array.last(model.segments), (last) => [last.node, last.node.length] as const),
      )
    : Option.orElse(
        Option.map(
          Array.findLast(model.segments, (segment) => index > segment.start),
          (segment) =>
            [segment.node, Math.min(segment.node.length, index - segment.start)] as const,
        ),
        () => Option.map(Array.head(model.segments), (first) => [first.node, 0] as const),
      );

/** The nearest element with an `id` from `node` up to, not including, `root`. */
export const nearestWithId = (root: Node, node: Node): Option.Option<Element> =>
  node === root
    ? Option.none()
    : isElement(node) && String.isNonEmpty(node.id)
      ? Option.some(node)
      : Option.flatMap(Option.fromNullOr(node.parentNode), (parent) => nearestWithId(root, parent));

/**
 * The text nodes `range` covers, each with the span of its data inside the
 * range, skipping unrendered elements' text.
 */
const coveredText = (
  range: Range,
): ReadonlyArray<{ readonly node: Text; readonly start: number; readonly end: number }> => {
  const found: Array<{ readonly node: Text; readonly start: number; readonly end: number }> = [];
  const visit = (node: Node): void => {
    if (isElement(node) && isUnrendered(node)) return;
    if (isText(node)) {
      if (!range.intersectsNode(node)) return;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (end > start) found.push({ node, start, end });
      return;
    }
    for (let child = node.firstChild; child !== null; child = child.nextSibling) visit(child);
  };
  visit(range.commonAncestorContainer);
  return found;
};

/**
 * Wraps each text node `range` covers in a new `tagName` element with
 * `attributes`, splitting the text at the range's ends.
 */
export const wrapRange = (
  range: Range,
  tagName: string,
  attributes: Readonly<Record<string, string>>,
): ReadonlyArray<Element> =>
  Array.map(coveredText(range), ({ node, start, end }) => {
    if (end < node.length) node.splitText(end);
    const piece = start > 0 ? node.splitText(start) : node;
    const wrapper = node.ownerDocument.createElement(tagName);
    for (const [name, value] of Record.toEntries(attributes)) wrapper.setAttribute(name, value);
    piece.parentNode?.insertBefore(wrapper, piece);
    wrapper.appendChild(piece);
    return wrapper;
  });

/** Undoes `wrapRange`: moves each wrapper's children out and re-joins the text. */
export const unwrap = (wrappers: ReadonlyArray<Element>): void => {
  for (const wrapper of wrappers) {
    const parent = wrapper.parentNode;
    if (parent === null) continue;
    while (wrapper.firstChild !== null) parent.insertBefore(wrapper.firstChild, wrapper);
    parent.removeChild(wrapper);
    parent.normalize();
  }
};
