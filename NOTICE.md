# Attribution and third-party licenses

Phynite's local application is distributed under GNU AGPL v3 only. Third-party
licenses apply to their respective components and are not replaced by AGPL.

- The Codex, Claude and Antigravity PNG marks in `public/brand/ai/` identify the optional
  provider integrations. Codex is an OpenAI product; Claude is an Anthropic
  product; Antigravity is a Google product. Their names and brand artwork remain the property of their respective
  owners and are not relicensed under Phynite's AGPL license. The bundled raster
  images were resized from user-supplied visual references, not obtained as an
  officially licensed asset pack. See `public/brand/ai/README.md` for provenance.
  Their use does not imply affiliation with or endorsement of Phynite.
- The Quantum ESPRESSO, LAMMPS, OVITO and BoltzTraP2 marks in
  `public/brand/modules/` identify compatible scientific software. Phynite Lab
  publishes the modules. Each name and mark belongs to its owner. No endorsement
  or grant of trademark rights is implied. Keep the artwork provenance in
  `public/brand/modules/README.md`. The BoltzTraP2 artwork from release 26.11.5
  retains GPL-3.0-or-later. Its source artwork and
  license (`BoltzTraP2-LICENSE.txt`) accompany the marks in the same directory.
- The integrated MD viewer comes from `jauhar-nr/md-prototype`, commit
  `fcef385d046c2425a008e798273213c073bc9ef6`, with Phynite adaptations. The project
  owner confirmed redistribution permission for this integration. Preserve
  `components/md-prototype/UPSTREAM.md` and `upstream.json` in corresponding source.
- SSSP 1.3.0 PBE cutoff metadata is distributed under CC-BY-4.0. Preserve the
  source, citations, license and attribution in `data/sssp/README.md` and
  `data/sssp/LICENSE.txt`. Pseudopotential binaries are separate downloads and
  are not included in this source or npm distribution.
- Geist, Geist Mono, Geist Pixel and Space Grotesk use their included SIL Open
  Font License notices. Publication fonts retain their Bitstream/DejaVu/Arev
  notices. The source tree keeps these under `public/fonts/`; native packages
  keep them under `app/public/fonts/`. See the font README for verified origins.
- KaTeX JavaScript retains its MIT license; its emitted fonts retain the separate
  SIL Open Font License, copyright and reserved font names recorded in
  `distribution/notices/web/`. Native packages include those full notices.
- JavaScript and frozen-core dependencies retain the actual license texts and
  exact package versions collected in each native package's
  `THIRD_PARTY_NOTICES.md`. Those dependencies are licensed separately.
- Linux sandbox components retain their original licenses and source notices
  under `distribution/notices/bootstrap/`. Matching source archives and build
  recipes are included in `distribution/sources/bootstrap/` and the corresponding
  source release. Scientific runtimes have their own installed license records.

Each release links the exact public source commit and includes corresponding
source and build scripts. Preserve all notices when redistributing or modifying
the application. The source offer and each dependency's license obligations
apply independently of where a repository is hosted.

## @noble/hashes (workflow compiler)

The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
