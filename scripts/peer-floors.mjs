/**
 * Peer-floor check: `vp run peer-floors [group...]`.
 *
 * The peer ranges in `pnpm-workspace.yaml` (`catalogs.*`) are tested claims.
 * Packages are grouped by the catalog their `effect` peer names (`peers`,
 * `ai-cloudflare-peers`, …), since the workspace holds one copy of `effect`.
 * The Effect line moves in lockstep: an `@effect/*` peer whose floor is not
 * the group's `effect` floor is an error, and the Effect-line packages a group
 * installs for itself move to that floor too.
 *
 * Each group is one run, except that a `||` union in a peer range is one run
 * per alternative's floor, over the packages that name that peer. The other
 * peers stay on their lowest floors, unless `pairedFloors` says that
 * alternative needs a later one. Runs with the same floors are merged, and a
 * run whose floors are all the default catalog's is dropped, since the main CI
 * job already tests those. A run rewrites the default `catalog` to its floors,
 * installs, checks that the floors are what got installed, and runs each
 * package's `check` and `test:unit`.
 *
 * With no argument every run goes in turn; `--list` only prints the runs and
 * their floors, and `--list --json` prints their ids (the CI matrix). Outside
 * CI the workspace file and lockfile are restored and the catalog versions
 * reinstalled afterwards; `--keep` leaves the last run's floors in place.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workspaceFile = path.join(root, "pnpm-workspace.yaml");
const lockFile = path.join(root, "pnpm-lock.yaml");

const args = process.argv.slice(2);
const keep = args.includes("--keep") || Boolean(process.env.CI);
const requested = args.filter((arg) => !arg.startsWith("--"));

/** `"@scope/name": value` or `name: value` at exactly `indent` spaces. */
const entryLine = (indent) => new RegExp(`^ {${indent}}("?)([^\\s":#]+)\\1:\\s*(.*?)\\s*$`);

/** Strips a trailing comment and one level of quotes from a YAML scalar. */
const scalar = (raw) => raw.replace(/\s+#.*$/, "").replace(/^(["'])(.*)\1$/, "$2");

/** The top-level key (`catalog`, `catalogs`, `overrides`, …) a line sits under. */
const sectioned = (text) => {
  let section;
  return text.split("\n").map((line) => {
    if (/^\S/.test(line)) section = line.replace(/:.*$/, "");
    return { line, section };
  });
};

/** The `name: value` entries of a flat top-level map such as `catalog` or `overrides`. */
const topLevelEntries = (text, section) =>
  sectioned(text).flatMap((row) => {
    const match = row.section === section && entryLine(2).exec(row.line);
    return match ? [[match[2], scalar(match[3])]] : [];
  });

/** Each named catalog under `catalogs`, as a map of package name to range. */
const namedCatalogs = (text) => {
  const named = new Map();
  let current;
  for (const { line } of sectioned(text).filter((row) => row.section === "catalogs")) {
    const header = /^ {2}([\w-]+):\s*$/.exec(line);
    if (header) named.set(header[1], (current = new Map()));
    const match = entryLine(4).exec(line);
    if (match) current?.set(match[2], scalar(match[3]));
  }
  return named;
};

/**
 * The default catalog and the named catalogs, read line by line: both are
 * flat maps of package name to version, which is all this needs (and keeps
 * the comments when the file is rewritten).
 */
const readCatalogs = (text) => ({
  catalog: new Map(topLevelEntries(text, "catalog")),
  named: namedCatalogs(text),
});

const parseVersion = (version) => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`peer-floors: not a plain version: ${version}`);
  return match.slice(1).map(Number);
};

const compareVersions = (left, right) => {
  const [xValue, yValue] = [parseVersion(left), parseVersion(right)];
  for (let index = 0; index < 3; index++)
    if (xValue[index] !== yValue[index]) return xValue[index] - yValue[index];
  return 0;
};

/**
 * The lowest version a range allows. Only the shapes the peer catalogs use:
 * `||` unions of `^x.y.z`, `~x.y.z`, `>=x.y.z` and exact versions.
 */
const lowest = (range) =>
  range
    .split("||")
    .map((part) => {
      const first = part.trim().split(/\s+/)[0];
      const match = /^(\^|~|>=|=)?(v?\d+\.\d+\.\d+)$/.exec(first);
      if (!match) throw new Error(`peer-floors: unsupported range: ${range}`);
      return match[2].replace(/^v/, "");
    })
    .reduce((accumulated, second) =>
      compareVersions(accumulated, second) <= 0 ? accumulated : second,
    );

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

const publishedPackages = readdirSync(path.join(root, "packages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => readJson(path.join(root, "packages", entry.name, "package.json")))
  .filter((manifest) => !manifest.private);

/** `catalog:<name>` → `<name>`; the bare `catalog:` is the default one. */
const catalogName = (spec) => /^catalog:(.*)$/.exec(spec)?.[1] || "default";

const originalText = readFileSync(workspaceFile, "utf8");
const { catalog, named } = readCatalogs(originalText);

/** The default catalog's entries that move with `effect` (one exact version). */
const effectLine = [...catalog].filter(([, version]) => version === catalog.get("effect"));

/** Each group's packages and the catalog versions that put them on their floors. */
const groups = new Map();
for (const manifest of publishedPackages) {
  const peers = manifest.peerDependencies ?? {};
  if (!peers.effect) continue;
  const group = catalogName(peers.effect);
  const entry = groups.get(group) ?? { packages: [], floors: new Map(), unions: new Map() };
  entry.packages.push(manifest.name);
  for (const [name, spec] of Object.entries(peers)) {
    const range = named.get(catalogName(spec))?.get(name);
    if (!range) throw new Error(`peer-floors: ${manifest.name}: no catalog range for ${name}`);
    if (range.includes("||")) {
      const union = entry.unions.get(name) ?? { range, users: [] };
      if (union.range !== range) {
        throw new Error(
          `peer-floors: ${group}: ${name} has two unions, ${union.range} and ${range}`,
        );
      }
      entry.unions.set(name, { range, users: [...union.users, manifest.name] });
    }
    const floor = lowest(range);
    const previous = entry.floors.get(name);
    if (!previous || compareVersions(floor, previous) > 0) entry.floors.set(name, floor);
  }
  groups.set(group, entry);
}
/** Every package a manifest names, in any dependency field. */
const namedBy = (manifest) =>
  ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((field) =>
    Object.keys(manifest[field] ?? {}),
  );
/** Named by the root manifest or pinned through `overrides` (`@effect/platform-node-shared`). */
const rootNames = new Set([
  ...namedBy(readJson(path.join(root, "package.json"))),
  "@effect/platform-node-shared",
]);
for (const [group, { packages, floors }] of groups) {
  const effectFloor = floors.get("effect");
  const used = new Set(rootNames);
  const pending = [...packages];
  for (const name of pending) {
    const manifest = publishedPackages.find((candidate) => candidate.name === name);
    for (const dependency of namedBy(manifest)) {
      // Workspace siblings are built and type-checked here too, so their
      // dependencies count.
      const sibling = publishedPackages.some((candidate) => candidate.name === dependency);
      if (sibling && !pending.includes(dependency)) pending.push(dependency);
      used.add(dependency);
    }
  }
  // Only the Effect-line packages this group installs for itself: the rest
  // need not exist at its floor.
  for (const [name] of effectLine.filter(([entry]) => used.has(entry))) {
    const own = floors.get(name);
    if (own && compareVersions(own, effectFloor) !== 0) {
      throw new Error(
        `peer-floors: ${group}: ${name} ${own} is not its effect floor ${effectFloor}; the Effect line moves in lockstep`,
      );
    }
    floors.set(name, effectFloor);
  }
}

/**
 * An alternative's floor whose own peer ranges exclude another peer's lowest
 * floor, and the lowest floor of that peer it accepts.
 */
const pairedFloors = new Map([
  // effect-xml 0.9 dropped effect-parse 0.4 to 0.6.
  ["@thomasfosterau/effect-xml@0.9.0", [["@thomasfosterau/effect-parse", "0.7.0"]]],
]);

/** The floor of each alternative of a `||` union. */
const alternatives = (range) => range.split("||").map((part) => lowest(part));

/** The default catalog's own floor for `name`, if it lists it. */
const defaultFloor = (name) => {
  const spec = catalog.get(name);
  return spec === undefined || /^(catalog|npm|workspace):/.test(spec) ? undefined : lowest(spec);
};

/**
 * The runs: one per group, or one per alternative of each `||` union in it.
 * Merged when their floors agree, and dropped when they are the default
 * catalog's.
 */
const runs = new Map();
for (const [group, { packages, floors, unions }] of groups) {
  const variants =
    unions.size === 0
      ? [{ id: group, packages, floors }]
      : [...unions].flatMap(([name, { range, users }]) =>
          alternatives(range).map((floor) => ({
            id: `${group}+${name.replace(/^@[^/]+\//, "")}@${floor}`,
            packages: users,
            floors: new Map([
              ...floors,
              [name, floor],
              ...(pairedFloors.get(`${name}@${floor}`) ?? []),
            ]),
          })),
        );
  for (const variant of variants) {
    const entries = [...variant.floors].toSorted(([first], [second]) =>
      first.localeCompare(second),
    );
    if (entries.every(([name, floor]) => defaultFloor(name) === floor)) continue;
    const key = JSON.stringify(entries);
    const existing = runs.get(key);
    runs.set(
      key,
      existing === undefined
        ? { ...variant, packages: [...variant.packages] }
        : {
            id: `${existing.id},${variant.id}`,
            packages: [...new Set([...existing.packages, ...variant.packages])],
            floors: existing.floors,
          },
    );
  }
}
const byId = new Map([...runs.values()].map((run) => [run.id, run]));

const unknown = requested.filter((id) => !byId.has(id));
if (unknown.length > 0) {
  console.error(
    `peer-floors: unknown run(s) ${unknown.join(", ")}; known: ${[...byId.keys()].join(", ")}`,
  );
  process.exit(2);
}
const selected = requested.length > 0 ? requested : [...byId.keys()];

const describe = (id) => {
  const { packages, floors } = byId.get(id);
  console.log(`\n== peer floors: ${id} (${packages.join(", ")})`);
  for (const [name, floor] of floors) console.log(`   ${name} ${floor}`);
};

if (args.includes("--list")) {
  if (args.includes("--json")) console.log(JSON.stringify(selected));
  else selected.forEach(describe);
  process.exit(0);
}

/**
 * The workspace file with each default-catalog entry in `floors` replaced,
 * and an `overrides` entry for each that has none, so a transitive copy
 * (`@effect/docgen` 4.0.0 depends on `@effect/platform-node` 4.1.x) lands on
 * the floor too.
 */
const withFloors = (text, floors) => {
  const overridden = new Set(topLevelEntries(text, "overrides").map(([name]) => name));
  const added = [...floors.keys()]
    .filter((name) => !overridden.has(name))
    .map((name) => `  "${name}": "catalog:"`);
  const floorLine = ({ line, section }) => {
    const match = section === "catalog" && entryLine(2).exec(line);
    return match && floors.has(match[2]) ? `  "${match[2]}": "${floors.get(match[2])}"` : line;
  };
  return sectioned(text)
    .map(floorLine)
    .flatMap((line) => (line === "overrides:" ? [line, ...added] : [line]))
    .join("\n");
};

/** The workspace's own `vp` once installed (its vitest is the one `@effect/vitest` pairs with), else the global one. */
const localVp = path.join(root, "node_modules", ".bin", "vp");
const vp = (vpArgs) => {
  const command = existsSync(localVp) ? localVp : "vp";
  console.log(`\n$ vp ${vpArgs.join(" ")}`);
  return spawnSync(command, vpArgs, { cwd: root, stdio: "inherit" }).status === 0;
};

/** The installed version of each floor (hoisted linker: one copy at the root). */
const installedMismatches = (floors) =>
  [...floors].flatMap(([name, floor]) => {
    const installed = readJson(path.join(root, "node_modules", name, "package.json")).version;
    return installed === floor ? [] : [`${name}: wanted ${floor}, installed ${installed}`];
  });

const originalLock = readFileSync(lockFile, "utf8");
const failures = [];
try {
  for (const group of selected) {
    const { packages, floors } = byId.get(group);
    describe(group);
    writeFileSync(workspaceFile, withFloors(originalText, floors));
    if (!vp(["install", "--no-frozen-lockfile"])) {
      failures.push(`${group}: install`);
      continue;
    }
    const mismatches = installedMismatches(floors);
    if (mismatches.length > 0) {
      failures.push(...mismatches.map((mismatch) => `${group}: ${mismatch}`));
      continue;
    }
    for (const name of packages) {
      for (const task of ["check", "test:unit"]) {
        if (!vp(["run", "--filter", name, task])) failures.push(`${group}: ${name}#${task}`);
      }
    }
  }
} finally {
  if (!keep) {
    writeFileSync(workspaceFile, originalText);
    writeFileSync(lockFile, originalLock);
    vp(["install", "--frozen-lockfile"]);
  }
}

if (failures.length > 0) {
  console.error(`\npeer-floors: failed\n${failures.map((failure) => `  ${failure}`).join("\n")}`);
  process.exit(1);
}
console.log(`\npeer-floors: ${selected.join(", ")} green on their floors`);
