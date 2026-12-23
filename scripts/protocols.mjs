// SPDX-License-Identifier: MIT
// Makes the protocols' types and checks from ai-platform's schemas, pinned at platform/
// (docs/decisions/0004-talking-to-the-cloud.md):
//
//   npm run protocols              writes them into src/shared/protocols/generated/
//   npm run protocols -- --check   fails if they differ from what is there (CI)
//
// The types cover every definition, and so do the checks: Ajv's standalone code, made here, so
// that nothing is compiled while the app runs. The app checks every body it receives, and the
// simulated cloud every body it is sent, as the cloud does; screens check what people type.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const prettier = require('prettier');
const { compile } = require('json-schema-to-typescript');
const Ajv2020 = require('ajv/dist/2020').default;
const standaloneCode = require('ajv/dist/standalone').default;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLATFORM = join(ROOT, 'platform', 'protocols');
const OUT = join(ROOT, 'src', 'shared', 'protocols', 'generated');
// Each protocol the app speaks:
// - `tellers`, the definitions of its schema that only tell bodies apart, which get no check of
//   their own;
// - `envelopes`, the definitions that check a whole message, by the type they are given: each
//   message's `type` brings its own fields, through `if` and `then`, which TypeScript cannot say.
const PROTOCOLS = [
  // Each endpoint knows which body it takes and gives.
  { name: 'app', tellers: /^from_(app|cloud)$/, envelopes: {} },
  // A device's message comes before its type is known, so set-up checks each one whole.
  { name: 'setup', tellers: /^is_/, envelopes: { from_app: 'Message', from_device: 'Message' } },
];
// The identifier the schemas are given here, for Ajv to resolve their references: any URI.
const BASE = 'https://ai-platform.invalid/protocols/';
// Ajv's own strictness, but for strictRequired: a `then` may require a property that its
// parent declares, as the app API's member does, which JSON Schema allows.
const AJV_OPTIONS = { code: { source: true, esm: true }, strict: true, strictRequired: false };
const VERSION = /version (\d+\.\d+)/;

/** The definitions to check: every one, but the tellers, of which there must be some. */
function checkedDefinitions(schema, tellers) {
  const names = Object.keys(schema.$defs);
  if (!names.some((name) => tellers.test(name))) {
    throw new Error(`${tellers}: expected definitions, which tell bodies apart`);
  }
  return names.filter((name) => !tellers.test(name));
}

/**
 * `node`, with each member of an `allOf` that names neither a type nor a definition given its
 * parent's type: one that only limits the value, such as a pattern of the app API's $defs/name, would otherwise be typed as an
 * object by json-schema-to-typescript, which made a name `{ [k: string]: unknown } & string`. The
 * schema means the same, since each member applies to the value that its parent types.
 */
function typedMembers(node) {
  if (Array.isArray(node)) return node.map(typedMembers);
  if (node === null || typeof node !== 'object') return node;
  const copy = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, typedMembers(value)]),
  );
  if (copy.type !== undefined && Array.isArray(copy.allOf)) {
    copy.allOf = copy.allOf.map((member) =>
      member.type === undefined && member.$ref === undefined
        ? { ...member, type: copy.type }
        : member,
    );
  }
  return copy;
}

/** The name json-schema-to-typescript gives a definition: `home_list` is `HomeList`. */
function typeName(definition) {
  return definition
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

/**
 * `code` with each character outside printable ASCII written as an escape, which a reviewer can
 * see: the patterns of a name hold control characters, the characters that set the direction of
 * text and characters that show nothing (the review checklist). Ajv's standalone code writes them
 * only in string literals, where an escape of each UTF-16 unit means the same.
 */
function escaped(code) {
  return code.replace(
    /[^\n\x20-\x7e]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

async function format(source, file) {
  const options = await prettier.resolveConfig(file);
  return prettier.format(source, { ...options, filepath: file });
}

/** The files to write for `protocol`, by path. */
async function generate({ name, tellers, envelopes }) {
  const path = join(PLATFORM, name, 'schema.json');
  const schema = JSON.parse(readFileSync(path, 'utf8'));
  const version = VERSION.exec(schema.title ?? '')?.[1];
  if (!version) {
    throw new Error(`${path}: its title gives no version`);
  }
  const id = `${BASE}${name}/schema.json`;
  const banner =
    '// SPDX-License-Identifier: MIT\n' +
    `// Generated by scripts/protocols.mjs from platform/protocols/${name}/schema.json, ` +
    `version ${version} (ADR-0004). Do not edit.\n`;
  const definitions = checkedDefinitions(schema, tellers);
  const typeOf = (definition) => envelopes[definition] ?? typeName(definition);

  const types = await compile({ ...typedMembers(schema), $id: id }, typeName(name), {
    bannerComment: '',
    unreachableDefinitions: true,
    additionalProperties: true,
    // A list's bounds are its check's to enforce: its type is an array, not a union of tuples.
    ignoreMinAndMaxItems: true,
    format: false,
  });
  for (const definition of definitions) {
    if (!new RegExp(`^export (interface|type) ${typeOf(definition)}\\b`, 'm').test(types)) {
      throw new Error(`${name}: no type ${typeOf(definition)} for ${definition}`);
    }
  }

  const ajv = new Ajv2020(AJV_OPTIONS);
  ajv.addSchema({ ...schema, $id: id });
  const checks = standaloneCode(
    ajv,
    Object.fromEntries(definitions.map((definition) => [definition, `${id}#/$defs/${definition}`])),
  );

  const declarations = [
    banner,
    "import type { ErrorObject } from 'ajv';",
    '',
    `import type * as Types from './${name}';`,
    '',
    '/** A check of one definition: whether `data` is one, and why not. */',
    'export interface Check<T> {',
    '  (data: unknown): data is T;',
    '  errors?: ErrorObject[] | null;',
    '}',
    '',
    ...definitions.map(
      (definition) => `export declare const ${definition}: Check<Types.${typeOf(definition)}>;`,
    ),
    '',
  ].join('\n');

  const files = {
    [join(OUT, `${name}.ts`)]: banner + '\n' + types,
    [join(OUT, `${name}-checks.d.ts`)]: declarations,
    [join(OUT, `${name}-checks.js`)]: banner + escaped(checks) + '\n',
  };
  for (const [file, source] of Object.entries(files)) {
    if (file.endsWith('.ts')) {
      files[file] = await format(source, file);
    }
  }
  return files;
}

async function main() {
  const check = process.argv.includes('--check');
  const stale = [];
  for (const protocol of PROTOCOLS) {
    for (const [file, source] of Object.entries(await generate(protocol))) {
      let current = null;
      try {
        current = readFileSync(file, 'utf8');
      } catch {
        current = null;
      }
      if (current === source) {
        continue;
      }
      if (check) {
        stale.push(relative(ROOT, file));
      } else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, source);
        console.log(`wrote ${relative(ROOT, file)}`);
      }
    }
  }
  if (stale.length > 0) {
    console.error(`not what platform/'s schemas make (run npm run protocols): ${stale.join(', ')}`);
    process.exit(1);
  }
}

await main();
