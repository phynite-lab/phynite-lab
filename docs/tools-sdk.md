# Canvas tools and the offline runner

[Tool Studio](https://developer.phynitelab.com/studio) is the separate authoring
portal for the SDK v2 preview. Production access remains locked until eligible
plans are available. The desktop app works offline with exported definitions.
Opening an old `/tools-sdk` bookmark takes you to **Installed**. No local tool
or project is transferred to the portal.

## Import and run a tool

1. In **Tools → Installed → ⋯ → Import JSON**, select the exported UTF-8 file.
   Try [Energy window](../examples/tools/energy-window.json). Compare the displayed
   SHA-256 with your expected digest. The publisher name is self-declared.
2. Review the version, operation and units. Choose **Install and enable**.
   The same version can be reinstalled only with identical source bytes. Use
   a new version for changes. Previously installed v1 tools remain available.
3. In a project, select **Add node** and search for the tool. Double-click
   the node and enter `0.125` eV. Leave the reference at 125 meV and tolerance
   at 0.5 meV. Choose **Save → Review run → Start run**. The expected result
   is 125 meV within tolerance. **Export result** writes a local JSON file.
4. Connect a downstream tool only when the output type and unit match its
   declared input. A connected source takes priority over manual entry.
   Changing the display unit leaves the output port and comparisons unchanged.
   Saved projects retain their definition, checksum and configuration.
   Re-enable the same version and source in the library to run them again.
5. For a standalone measurement open **Tools → Installed → ⋯ → Manage imported
   tools → Use tool**. Enter your scalar or a single periodic cell and choose
   **Run locally**. Append up to seven more compatible tools. **Save run with
   input** includes the exact input text. Review its contents before sharing.

Try installing [Cell volume](../examples/tools/cell-volume.json) and [Cell volume
in nm³](../examples/tools/volume-scale.json). Connect a saved periodic structure
to the first node and feed its output to the second. The first computes the
absolute determinant of the cell vectors in Å³. The second divides it by 1,000.

**Disable** hides a version from Add node and blocks dependent runs in the app.
**JSON** downloads its source. The trash icon asks for confirmation before
uninstalling. The library stores up to 64 sources and their enabled flags per
local profile and connected account in browser storage. Clearing site data
removes the library. The app refuses to overwrite an unreadable library.

## SDK v2

Use the v1 fields below with `schema` set to `phynite-tool-v2` and `target`
set to `local`. The same 16 KiB limit and closed list of keys apply.

| Extra field | Contract |
| --- | --- |
| `description` | Plain text, up to 240 UTF-16 code units |
| `logo` | `box`, `atom`, `chart`, `layers`, `ruler` or `sigma` |
| `minAppVersion` | Minimum three-component application version. Also requires a build with the v2 reader. |
| `fields` | Up to 16 distinct field definitions in display order |

Every field has a slug `id`, a plain `label`, a `type` and a boolean `required`.
A typed `default` is optional. Number and safe integer fields accept inclusive
`min` and `max`. Text accepts up to 120 UTF-16 code units. Toggles are boolean.
Select and unit fields declare 1–16 distinct strings in `options`. A
`visibleWhen` object contains `field` (an earlier ID) and a typed `equals`.
Only visible fields contribute to the calculation.

The `displayUnit` binding applies to a unit choice in the same dimension.
The numeric `reference` and positive `tolerance` bindings must occur together
with matching conditions. They evaluate the absolute difference in the output
port unit against the inclusive tolerance. Other fields are recorded as
parameters. Only host operations can perform calculations. Manifests have no
external code, path, shell, solver or network entry points.

Canvas stores the manifest source and digest alongside its configuration.
The local Python core validates against the same bounded TypeScript compiler
that performs the calculation. A saved result records the operation, tool
version, manifest and compiler digests, parameters, input and upstream
fingerprint, scalar result and unit. A changed input marks prior results as
outdated. Layout changes preserve the scientific fingerprint. The export
uses `phynite-tool-result-v1`. Measurements depending on an atom count require
an ordered structure with fully occupied sites.

## Operations

| Capability | Input | Scalar output | Calculation |
| --- | --- | --- | --- |
| `convert-units` | `scalar` | Different unit in the same group | Exact decimal shift |
| `cell-volume` | `structure`, Å | Å³ | Absolute determinant of the three cell vectors |
| `volume-per-atom` | `structure`, Å | Å³/atom | Cell volume divided by atom count |
| `number-density` | `structure`, Å | atoms/Å³ | Atom count divided by cell volume |

Supported scalar groups are eV ↔ meV, eV/atom ↔ meV/atom, Å ↔ nm ↔ pm, Å³ ↔ nm³, Å³/atom ↔ nm³/atom, atoms/Å³ ↔ atoms/nm³, Pa ↔ MPa ↔ GPa ↔ bar ↔ kbar, and fs ↔ ps ↔ ns. Conversions within a group may use any two distinct units. Scalar inputs accept up to 48 characters, including an optional sign, decimal point and base-10 exponent of up to two digits.

Structure measurements use the [app parser](../lib/structure-parsers.ts) and [cell geometry](../lib/crystal-cell.ts) in double precision. Use one periodic cell with 1–5,000 atoms, up to 1 MiB in UTF-8. Choose **POSCAR** for VASP POSCAR or CONTCAR, including scale factors, or **EXTXYZ** for a single extended XYZ frame. Extended XYZ requires a quoted nine-number `Lattice` and species followed by three Cartesian coordinates. Omitted periodicity defaults to periodic along all axes for this format. Explicit nonperiodic axes are rejected. Plain XYZ bounding boxes cannot be used. Cell metrics include all vacuum in the supplied cell.

The `phynite-tool-run-v1` record contains the UTC timestamp, exact input text and format, optional source filename, SHA-256 of the UTF-8 input, and each step’s exact manifest text, SHA-256, parsed metadata, ports, method and scalar result string. Cell measurements also include scaled vectors in Å, atom count and volume in Å³. Opening a file retains its original byte order mark and line endings in the record. Editing the text records the edited value. Checksums support comparison of bytes and do not authenticate publishers.

## Validate and run from source

Use Node.js 22.13 or newer from the repository root.

```sh
node --experimental-strip-types scripts/validate-tool.mjs examples/tools/energy.json
node --experimental-strip-types --test tests/tools-sdk.test.ts tests/tool-node.test.ts
```

The CLI exits with 0 for a valid manifest, 1 for a schema failure and 2 for an unreadable, oversized or missing file. The [validator](../lib/tools-sdk.ts) exposes `validateToolManifest(source)`, which returns either `{ ok: true, manifest }` or `{ ok: false, issue }`. The [runner](../lib/tools-sdk-run.ts) validates ordered source strings and compatible ports again before calculating. For example, use this in an ES module from the repository root with TypeScript stripping enabled.

```js
import { readFile } from 'node:fs/promises'
import { runLocalTools } from './lib/tools-sdk-run.ts'

const source = await readFile('examples/tools/pressure.json', 'utf8')
const run = await runLocalTools([source], { format: 'scalar', text: '10' })
console.log(run.steps[0].value, run.steps[0].manifest.outputs[0].unit)
```

## phynite-tool-v1

A manifest is a UTF-8 JSON object up to 16 KiB. Supply exactly the following fields once each. The validator rejects extra fields at every level, including entry points, scripts, permissions and URLs.

| Field | Accepted value |
| --- | --- |
| `schema` | `phynite-tool-v1` |
| `publisher` | A self-declared slug. The names `phynite`, `phynitelab`, `official` and their hyphenated spellings are reserved. |
| `id` | The publisher, a dot and a tool slug, e.g. `example-lab.energy-scale`. |
| `name` | A plain label from 1 to 64 UTF-16 code units without surrounding whitespace, control characters, line separators or angle brackets. |
| `version` | Three decimal components, e.g. `1.0.0`. Each component has one to nine digits without leading zeros. |
| `target` | `local` for installable tools. Older `local-preview` definitions are for standalone validation only. |
| `capability` | One operation listed above. New operations require host code and tests. |
| `inputs`, `outputs` | One-element arrays. Each object has exactly `id` (a slug), `type` (`scalar` or `structure`) and `unit`. Port IDs must differ. |

A slug starts with a lowercase ASCII letter and uses lowercase ASCII letters, digits and single internal hyphens, up to 40 characters.
