# Materials Project and local structure imports

**Materials Project** is the only online database offered in the workspace.
Create or select a destination project before importing. Local files work
without a database account.

- For a file, open **Materials → Import → Choose file**. Review the formula,
  atom count, lattice, periodic axes and SHA-256, choose a project and select
  **Save to project**.
- For a database record, open **Materials → Materials Project**, enter your
  [API key](https://next-gen.materialsproject.org/api) under **Database access**,
  then choose **Save API key** and **Test connection**. Choose a project and
  select **Search Materials Project**. The [credential guide](settings-preferences.md#materials-project-api-key)
  explains local storage and the `MP_API_KEY` fallback.
- In a Crystal structure editor, choose **Materials Project** to replace the
  structure in that node while retaining its Canvas connections. Review the
  selected geometry before choosing **Use structure**.

Search by formula, chemical system, element list or a Materials Project ID.
**Filters and sorting** lets you restrict the space group, number of sites,
band gap (eV) and energy above hull (eV/atom). Sort by sites, gap or energy
above hull. The workspace requests up to 12 records per page. A failed lookup
does not switch databases. **Source notes** explains omitted records.

Imports accept up to 5,000 sites. Invalid or singular cells, unresolved implicit
atoms and unsupported assemblies are rejected. Missing properties remain
unavailable. Densities use g/cm³ and lattice vectors use Å. No stability label
is inferred from an unreported boolean.

## Inspect and choose the cell

Click a result to preview the exact imported geometry with the shared crystal
viewport. Inspect its lattice, site count, periodicity, properties, source URL and
checksum. Check the desired record on the current page and choose **Import**
from the Materials search. In **Materials → Saved**, select a structure to
review its 3D view and source, then choose **Add to Canvas** or **Open on Canvas**.

**Cell from source** preserves its normalized geometry. **Primitive cell** and
**Conventional cell** use `spglib.standardize_cell` in the already installed local
DFT runtime. Install it in **Modules → Quantum ESPRESSO** if needed. Conversion
runs in the existing native sandbox, with a displayed symmetry tolerance in Å,
`angle_tolerance=-1` and `no_idealize=True`. Basis lengths, angles and atomic
positions are not idealized. The method, spglib version and parameters are saved.
See [spglib's API](https://spglib.readthedocs.io/en/v2.8.0/api/autodoc/spglib.html#spglib.standardize_cell).

Standardization accepts fully periodic, ordered structures with at most 2,000
sites. A source with partial/mixed occupancies, nonperiodic axes or reported
magnetic ordering without per-site magnetic symmetry must retain its source cell
or use an appropriate ordered configuration. No approximate reduction is applied.
The runtime checks composition ratios and volume per site before returning a cell.

Supercell repeats create actual imported sites, independently of the viewport's
display repeats. Each axis accepts 1–16 repeats, subject to the 5,000-site import
limit. They retain species, occupancies, periodicity and a transformation record.
Nonperiodic axes stay nonperiodic. Repeats duplicate the finite system and its
cell spacing without enabling periodic boundary conditions.

## Retained evidence

Each database import retains the source CIF or serialized JSON record, its SHA-256,
database/source ID, official URL, retrieval time, source modification time when
reported, normalized source-geometry SHA-256 and terms URL. Source JSON is an
individual record serialized by the adapter, rather than the entire HTTP response.
Derived-cell hashes and operations are stored separately from original provenance.

MD imports keep an original CIF when it is unchanged. Derived and JSON-source
geometries use extended XYZ with explicit cell vectors and periodic axes, without
decimal rounding or rotating a tilted cell into a different coordinate frame.
Its source record and transformation history remain attached. Mixed or partially
occupied structures need an ordered configuration before a derived atomic XYZ
can be written.

## Compatibility adapters

Older backend clients and saved provenance may refer to the adapters below.
These technical limits apply to the underlying adapters. Only Materials Project
appears in the workspace database browser. The adapter API accepts a maximum
of 30 records per page. Public OPTIMADE requests never receive the Materials
Project key.

| Adapter | Property filters | Sort | Paging |
| --- | --- | --- | --- |
| COD | None | Source order | Pages within the returned coordinate-record list |
| Materials Project | Space group, site counts, band gap, energy above hull | Sites, gap, energy above hull | Offset |
| OQMD | Space group, site counts, gap, stability distance | Stability distance | Offset |
| AFLOW | Space group, site counts, gap | Source order | Page number |
| JARVIS-DFT | Site counts | Source order | First page only, up to 20 records |
| Alexandria PBE | Space group, site counts, gap, energy above hull | Sites, gap, energy above hull | Offset |
| NOMAD | Space group and site counts | Sites | Offset |

The OPTIMADE adapters use the [provider registry](https://providers.optimade.org/),
the [OPTIMADE specification](https://github.com/Materials-Consortia/OPTIMADE/blob/master/optimade.rst)
and provider-specific fields. Page requests rebuild a fixed HTTPS endpoint.
Untrusted `links.next` URLs are never fetched.

AFLOW requires element lists such as `Si-O` for compounds. Exact formula
matching is unavailable. Records with bulk composition fractions in place of
per-site occupancies are omitted with a source note. JARVIS ignores paging
and sort parameters and can match additional elements in an element-list
search. Its `-99999` sentinel denotes missing data. Other reported values,
including negative stability distances in eV/atom, are retained.

The compatibility search tool returns source IDs and checksums. Import refetches
and checks the selected record before requesting a project change. An import
does not start a solver. Installing an external agent guide does not enable
these tools.
