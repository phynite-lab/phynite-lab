# Study plans and publication evidence

Phynite Lab 0.1.40 extends Studies and Labbook with approved experiment queues and evidence from publications. It needs a desktop core and UI from the same revision. Execution stays on the desktop or an explicitly chosen cluster. Research members can follow eligible team results on the web.

## Go from a paper to a study

1. Open **Labbook → Literature**. Search with public keywords or an identifier. Inspect each provider's status and any conflicts. Select a year range for keyword searches. A provider outage leaves its coverage unknown.
2. Read the abstract and follow references or citations. Keep a versioned preprint separate from its journal article. Save the reading list or download its included records as CSL JSON for Zotero or BibTeX.
3. Choose **Project evidence** and a project. Import a local text PDF, or use **Record evidence** on an identified publication. A PDF can have up to 150 pages and 10 MiB. Use the index, captions, references or search for a phrase. Scanned images may require separate OCR. Check the original page when layout, signs or equations matter.
4. Select up to 2,000 characters in one section. Choose DFT or MD, then **Use selection**. Review parameter candidates and their units. *Missing* means the selected text did not provide a recognized value. *Review* marks ambiguous input. The parser does not convert values or update the solver. Extract separate claims for competing settings.
5. Write the claim in your own words. In a team project, saving with a public DOI or arXiv citation queues the claim and citation for that workspace. Leave private material out of the claim. You can record a measured quantity from the publication in the indicated unit. Check normalization and sign before entering it.
6. Open the saved claim in the evidence matrix. Choose **Create replication study**, set a question, hypothesis, case values and observable, then save the draft. An abstract stays labeled as an abstract. Metadata alone cannot supply a replication or a value.
7. In **Studies**, choose **Use proposal** and select the intended saved template. Configure missing fields yourself. Check structure, method, potential and all controls before creating the cases. Creating nodes and reviewing a plan submit no jobs. Each proposal has a distinct Canvas study ID. Reopening the project restores that link even if another proposal uses the same cases. Choose **Detach proposal** to start an independent local study. Revising a replication keeps its original citation and requires fresh approval.
8. Review and approve the plan locally. Once measurements finish, choose **Compare cases**. The publication report links the selected page and quote digest to the attempt, retained input and result manifest. The signed difference is the measured value minus the reader's transcription. A numerical match cannot establish physical equivalence.

The desktop keeps the PDF, index, quotations and parameter candidates outside project sync and snapshot exports. It verifies the saved claim and exact excerpt against the original source before granting access or approving a replication. A text selection may include untrusted instructions. Treat it strictly as evidence. The publication report omits the quote. The full experiment ledger can contain private configuration metadata and belongs on the source device.

## Approve a bounded study

Choose one directly connected, saved structure per primary calculation. A single plan uses one axis and destination. Prepare pseudopotentials or the complete MD potential and element mapping before review. List the intended values explicitly. The first value is the baseline. Cases inherit their template settings, and changes to the template leave existing cases alone. Attached downstream analyses need separate review.

| Axis | Value | Interpretation |
| --- | --- | --- |
| `cutoff`, `density-cutoff` | Ry | Vary one QE cutoff and hold the other fixed |
| `k-grid` | Integer | Uniform mesh on periodic axes, preserving other directions and shifts |
| `volume` | Percentage change in volume | Fixed fractional coordinates. Fit a local quadratic when the minimum is bracketed |
| `isotropic`, `strain-a`, `strain-b`, `strain-c`, `biaxial-ab`, `ca-ratio` | Percentage change | Inspect the fixed-coordinate energy curve. Internal relaxation requires a separate calculation |
| `shear-xy`, `shear-xz`, `shear-yz` | Engineering shear percent | Compare sampled cases against the baseline |
| `charge`, `smearing` | e/cell, Ry | Compare like-for-like cases within the declared model |
| `target-temperature` | K | Vary one constant NVT or NPT target, keeping initialization, damping and sampling fixed |
| `velocity-seed` | Positive integer | Vary one initialization seed before dynamics. Use at least three distinct seeds |

For cutoff and mesh series, run increasing values sequentially. The spread of the last **three** verified energies per atom must fit inside the chosen tolerance to stop early. This is a numerical criterion for the sampled range. Check a denser reference independently. Larger cutoffs can change the required density cutoff, so evaluate that separately.

For a cell scan use five or more distinct points near a minimum. The fit uses energy differences relative to the lowest sample. Both end points must lie above the sampled minimum, and the fitted minimum must be inside the range. A flat series within eight floating-point units of the retained energies is labeled *unresolved*. Check the RMSE in eV/atom. For a three-dimensionally periodic volume scan with a verified atom count, the curvature gives a local bulk modulus in GPa. The app withholds that estimate when residuals exceed tolerance. This diagnostic cannot replace a validated equation of state over a wider pressure range.

For MD, specify a production interval in ps with at least two samples. Each trajectory contributes the arithmetic mean of its samples within that window. Use evenly spaced samples and identical times across cases. Inspect thermalization and autocorrelation independently. A final repeated tally counts once. For replicas the estimate uses the sample standard deviation of the run means divided by the square root of the number of seeds. Distinct seeds alone cannot prove independent trajectories.

### Limits and recovery

- Review the computer or cluster, CPU or MPI allocation, memory, total elapsed time, per-job limit, CPU-hours, maximum jobs and parallel jobs. The CPU reservation assumes the full per-job limit for every permitted CPU allocation. A job that finishes early does not increase the approved job count.
- The local driver writes an intent with a stable ID before each submission. It reconciles that receipt after restart. If acceptance is unclear, it stops for review. Never infer that an unreachable machine is idle. Inspect the original receipt before starting a replacement.
- **Pause** prevents new submissions. In-flight jobs and time limits continue. **Stop** prevents further dispatch and requests cancellation of active work. Confirm terminal state with the scheduler. Queue and offline time count toward elapsed limits. Keep the app running for active supervision. A remote scheduler can continue while the app is closed.
- A solver warning pauses collection for review. **Continue collection only** acknowledges only the warnings displayed for that plan. Further data cannot establish convergence under that approval. Scientific failure, model changes or missing evidence stop dispatch. Revised plans require fresh approval.
- The ledger records the approval, fixed-input digests, decisions, job receipts, measurements, diagnostics and timestamps. Keep original input files, solver and potential versions and artifact hashes with independent archives. Reports are derived evidence.

See [local evidence access](local-evidence.md#study-permission) to let an external agent submit a draft. The agent may close after approval. The desktop drives the queue.

### Team history and rollout

Deploy the paginated Research Memory reader and writer before distributing this client. Legacy readers receive a recent window of at most 128 compatible records. Updated readers can page through older and newer history, 64 records at a time. A new client falls back to the previous reader only on an unsupported initial page request. Permission denials stay denials. New event types require the updated service.

For an authorized team project, eligible public claims, study progress, stop reasons and verified outcomes flow automatically to Research Memory. The relay rechecks membership and the current project binding. Private source text, inputs, logs, SSH configuration and financial data stay local. A local queue entry does not confirm delivery. Check the delivery status before relying on the team copy.

A completed run may include a measured energy and a solver warning. **Compare** queues a separate team comparison only for a compatible baseline and at least one other completed run without warnings. The desktop recomputes each value from the retained result and checks the input and manifest digests. For MD, it uses the exact selected window in ps and checks the converted structure, position units and OVITO version. These verification inputs stay local. The original completion and its warning remain visible even if no comparison is sent.
