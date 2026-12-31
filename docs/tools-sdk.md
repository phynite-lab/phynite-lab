# Local Tools SDK

Open **Tools → Local tools → Tools SDK** in the local app, or visit `/tools-sdk`. The editor and catalog use the same declarative manifest validator and browser calculations. Publisher IDs in Local tools are self-declared. Only the separate official catalog uses the Phynite Lab publisher.

## Create, install and run a tool

1. Choose a template, load an installed definition or use **Open** to read a UTF-8 manifest. Edit the JSON, including your publisher, ID and version. The editor reports the first invalid field. **Save JSON** exports your definition.
2. Test a decimal input or paste or open a structure. Select the correct format and choose **Run locally**. Enter your own data before using the result. The starting scalar value in the editor is an example.
3. Choose **Install and enable** to keep the definition in the current browser and profile. Alternatively, choose **Import JSON** in Local tools, review the tool ID, version, operation and units, then confirm installation.
4. Under **Local tools**, select **Use tool**. Optionally select an enabled tool with a matching input type and unit for the next step. Run up to eight steps. The app displays each intermediate value and unit. Removing a step removes all subsequent steps.
5. Choose **Save run with input** to download a JSON record. This includes the scientific input, so consider its contents before sharing. Closing the runner clears the working copy.

Try installing [Cell volume](../examples/tools/cell-volume.json) and [Cell volume in nm³](../examples/tools/volume-scale.json). Open the first tool, supply a POSCAR, and select the second tool as the next step. The first computes the absolute determinant of the scaled cell vectors in Å³. The second divides that volume by 1,000 to obtain nm³.

Use **Disable** to prevent catalog use and block dependent runs, or **Enable** to reverse it. The **JSON** button downloads the installed source. To modify an installed version, open it in the SDK and change the ID or version. Versions coexist, and installing a different definition under an existing ID and version fails. To remove a version, select the trash icon and confirm **Uninstall**.

The library stores up to 64 manifest sources and their enabled flags under the local profile and connected account in browser storage. Clearing site data clears the library. Export important definitions separately. When storage is unavailable or damaged, the editor can still test and export definitions. The app refuses to overwrite an unreadable library.

Local tools accept only inputs you provide. They do not read project files, install executable code, run solvers, access network resources or publish tools. The library excludes run inputs and results. The SDK tests drafts independently of catalog enablement.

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
node --experimental-strip-types --test tests/tools-sdk.test.ts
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
| `target` | `local` for installable tools. Older `local-preview` definitions can be tested in the SDK only. |
| `capability` | One operation listed above. New operations require host code and tests. |
| `inputs`, `outputs` | One-element arrays. Each object has exactly `id` (a slug), `type` (`scalar` or `structure`) and `unit`. Port IDs must differ. |

A slug starts with a lowercase ASCII letter and uses lowercase ASCII letters, digits and single internal hyphens, up to 40 characters.
