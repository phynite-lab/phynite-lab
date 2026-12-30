# Tools SDK developer preview

Open `/tools-sdk` in the running local application. Edit the example or open a UTF-8 JSON file, enter a sample value and use **Save JSON** to download a valid manifest. Edits stay in this tab until you save them. The preview displays a node and performs a built-in unit conversion. It has no installation, publication, project access or execution API. The Tools catalog remains limited to official tools.

## Validate a manifest

The [example](../examples/tools/energy.json) converts 0.125 eV/atom to 125 meV/atom. These are example inputs and their conversion, independent of any solver or project.

From the repository root with Node.js 22.13 or newer, run

```sh
node --experimental-strip-types scripts/validate-tool.mjs examples/tools/energy.json
node --experimental-strip-types --test tests/tools-sdk.test.ts
```

The CLI exits with 0 for a valid manifest, 1 for a schema failure and 2 for an unreadable, oversized or missing file. The browser and CLI share [the TypeScript SDK](../lib/tools-sdk.ts). `validateToolManifest(source)` returns either `{ ok: true, manifest }` or `{ ok: false, issue }`. After validation, call `previewConversion(value, from, to)` with a decimal string and the two port units. It returns the converted decimal string or `null` for unsupported input. The conversion shifts decimal digits directly to preserve precision.

## phynite-tool-v1

A manifest is a UTF-8 JSON object up to 16 KiB. Supply exactly the following fields once each. The validator rejects extra fields at any level, including script paths, commands, URLs and permissions.

| Field | Accepted value |
| --- | --- |
| `schema` | `phynite-tool-v1` |
| `publisher` | A self-declared slug. The names `phynite`, `phynite-lab` and `official` are reserved. Validation cannot verify publisher identity. |
| `id` | The publisher, a dot and a tool slug, e.g. `example-lab.energy-scale`. |
| `name` | A plain label from 1 to 64 UTF-16 code units without surrounding whitespace, control characters, line separators or angle brackets. |
| `version` | Three decimal components, e.g. `1.0.0`. Each component has one to nine digits without leading zeros. |
| `target` | `local-preview` |
| `capability` | `convert-units` |
| `inputs`, `outputs` | One-element arrays. Each port object has exactly `id` (a slug), `type` (`scalar`) and `unit`. Port IDs must differ. |

A slug starts with a lowercase ASCII letter and uses lowercase ASCII letters, digits and single internal hyphens, up to 40 characters. Supported conversions are eV/atom ↔ meV/atom and eV ↔ meV. Converting a total energy to a per-atom quantity requires an atom count and is rejected. Sample values accept up to 48 characters, including an optional sign, decimal point and base-10 exponent with at most two digits.

The preview has no third-party loader. New capabilities require explicit host implementation, validation and tests. A valid manifest alone cannot register nodes or grant capabilities.
