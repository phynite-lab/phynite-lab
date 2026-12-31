"""Explicit, receipt-bound compute node checks. A login probe never qualifies MD."""
from __future__ import annotations

import json
import re
import secrets
import threading
import time

from backend.local_api.domain.phynite_core import ApiError, utc_now
from backend.local_api.hpc_profiles import HpcProfileStore, _profile_digest, _ssh_client, validate_hpc_allocation
from backend.local_worker.hpc import HpcError, job_id
from backend.local_worker.hpc_remote import CancelledBeforeSubmit, HpcRemoteJobManager, HpcSshError
from backend.local_worker.remote_md import canonical, digest, qualification_input, runner_identity

PREFIX = "HPC_MD_CHECK#"
ACTIVE = {"scheduled", "submitting", "polling", "collecting"}


def public(row: dict) -> dict:
    info = {key: row[key] for key in ("id", "state", "updatedAt", "schedulerState", "jobNumber",
            "message", "cancelRequested", "architecture", "lammpsVersion", "transfer", "science") if key in row}
    if info.get("state") == "ready" and row.get("runnerSha256") != runner_identity():
        info.update(state="outdated", message="Run the check again with the updated MD runner.")
    return info


def qualified(services, affinity: dict, allocation: dict | None = None) -> tuple[dict, dict]:
    store = HpcProfileStore(services)
    checksum = affinity["profileSha256"]
    profile = store.snapshot_by_checksum(checksum)
    current = profile and store.get(profile["id"])
    check = store._get(PREFIX + checksum)
    if (not current or current["profileSha256"] != checksum or current["scheduler"] != affinity["scheduler"]
            or _profile_digest(current) != checksum or _profile_digest(profile) != checksum
            or not check or check.get("state") != "ready" or check.get("runnerSha256") != runner_identity()
            or check.get("profileId") != current["id"] or check.get("profileSha256") != checksum
            or check.get("transfer") != "verified" or check.get("science") != "verified"
            or not re.fullmatch("[a-f0-9]{64}", str(check.get("environmentSha256", "")))):
        raise ApiError(409, "Run the MD compute-node check for this saved cluster first.", "MD_HPC_UNAVAILABLE")
    request = validate_hpc_allocation(allocation, current)
    if any(request.get(key) != current["defaults"].get(key) for key in ("queue", "account")):
        raise ApiError(409, "Use the qualified queue and account or qualify a separate profile.", "MD_HPC_QUEUE")
    return request, check


def runtime_manifest(path, architecture: str) -> dict:
    from backend.local_worker.worker import parse_lammps_help
    from backend.local_api.domain.api import normalize_worker_runtime_manifest
    if path.stat().st_size > 1_048_576:
        raise ValueError("Invalid inventory length")
    version, packages, styles = parse_lammps_help(path.read_text())
    if "lj/cut" not in styles.get("pair", []) or version == "LAMMPS version unavailable":
        raise ValueError("Incomplete compute-node style inventory")
    return normalize_worker_runtime_manifest({
        "schemaVersion": 2, "executionMode": "native", "manualInput": False,
        "architecture": architecture, "lammpsVersion": version, "styles": styles,
        "packages": packages, "pairStyles": styles["pair"], "workflowVersions": [2], "runnerProtocol": 1,
    })


class MdQualifications:
    def __init__(self, services):
        self.services = services
        self.store = HpcProfileStore(services)
        self.next_check = 0.0
        self.lock = threading.Lock()
        self.pending = threading.Event()
        self.pending.set()  # Discover outstanding receipts once on desktop startup.

    def _save(self, record: dict, **changes) -> dict:
        with self.services.table.atomic():
            current = self.store._get(record["SK"])
            if current and current["id"] == record["id"] and current.get("cancelRequested"):
                record["cancelRequested"] = True
            record.update(updatedAt=utc_now(), **changes)
            self.services.table.put_item(Item=record)
        return record

    def request(self, identifier: str, body: dict) -> dict:
        if (not isinstance(body, dict) or set(body) != {"action", "profileSha256", "previousId"}
                or body["action"] not in ("run-argon-10", "cancel", "read-receipt")):
            raise ApiError(400, "Review the compute-node check before submitting.", "INVALID_HPC_CHECK")
        with self.services.table.atomic():
            profile = self.store.get(identifier)
            if (not profile or profile["profileSha256"] != body["profileSha256"]
                    or _profile_digest(profile) != body["profileSha256"]):
                raise ApiError(409, "Cluster changed. Review the saved profile.", "HPC_PROFILE_CHANGED")
            checksum = profile["profileSha256"]
            key = PREFIX + checksum
            previous = self.store._get(key) or {}
            if previous.get("id", "") != body["previousId"]:
                raise ApiError(409, "This check changed. Reload its status.", "HPC_CHECK_CHANGED")
            active = previous.get("state") in ACTIVE
            if body["action"] == "read-receipt":
                if previous.get("state") != "reconcile":
                    raise ApiError(409, "No outstanding check to reconcile.", "HPC_CHECK_CHANGED")
                # Enter the polling path directly. No receipt can cause submission from this state.
                record = self._save(previous, state="polling", message="Reading the private receipt.")
            elif body["action"] == "cancel":
                if not active:
                    raise ApiError(409, "No active check to cancel.", "HPC_CHECK_CHANGED")
                record = self._save(previous, cancelRequested=True)
            elif active:
                record = previous
            else:
                if previous.get("state") == "reconcile":
                    raise ApiError(409, "Inspect the uncertain scheduler receipt before another submission.", "HPC_CHECK_UNCERTAIN")
                if any((job.get("executionAffinity") or {}).get("profileSha256") == checksum
                       and job.get("status") not in {"COMPLETED", "FAILED", "CANCELLED"}
                       for kind in ("CALCULATION", "MD_SIMULATION")
                       for job in self.services.list_owner_items(self.services.owner, kind)):
                    raise ApiError(409, "Finish active jobs before rechecking this profile.", "HPC_PROFILE_IN_USE")
                record = self._save({"PK": self.store.pk, "SK": key, "id": "mdq-" + secrets.token_hex(12),
                    "profileSha256": checksum, "profileId": identifier, "runnerSha256": runner_identity(),
                    "state": "scheduled", "transfer": "pending", "science": "pending"})
        self.next_check = 0.0
        self.pending.set()
        return public(record)

    def tick(self) -> None:
        if not self.pending.is_set() or time.monotonic() < self.next_check or not self.lock.acquire(blocking=False):
            return
        self.next_check = time.monotonic() + 10
        threading.Thread(target=self._cycle, daemon=True, name="md-compute-check").start()

    def _cycle(self):
        try:
            self.pending.clear()
            rows = self.services.table.query(KeyConditionExpression="PK = :pk AND begins_with(SK, :prefix)",
                    ExpressionAttributeValues={":pk": self.store.pk, ":prefix": PREFIX}).get("Items", [])
            for row in rows:
                if row["state"] in ACTIVE:
                    self.pending.set()
                    self.advance(row)
        except Exception:
            self.pending.set()
            raise
        finally:
            self.lock.release()

    def advance(self, row: dict):
        identifier, checksum = row["id"], row["profileSha256"]
        work = self.services.data_dir / "work" / "qualification" / identifier
        path = work / "receipts" / (identifier + ".json")
        receipt = None
        recovering = row["state"] != "scheduled"
        try:
            snapshot = self.store.snapshot(row["profileId"], checksum)
            if not snapshot or _profile_digest(snapshot) != checksum or row["runnerSha256"] != runner_identity():
                raise ValueError("Missing profile or changed runner")
            profile = {k: v for k, v in snapshot.items() if k not in {"PK", "SK", "immutable"}}
            allocation = validate_hpc_allocation({"nodes": 1, "ranksPerNode": 1, "memoryMiBPerNode": 2048,
                                                  "wallSeconds": 300}, profile)
            payload, files = qualification_input(identifier)
            manager = HpcRemoteJobManager(_ssh_client(profile["connection"]), profile, allocation)
            manager.calculation_type, manager.md_input = "md-qualification", payload
            if path.is_file():
                receipt = json.loads(path.read_text())
            elif row["state"] == "scheduled":
                self._save(row, state="submitting")
                if row.get("cancelRequested"):
                    return self._save(row, state="cancelled")
                def check():
                    if self.store._get(row["SK"]).get("cancelRequested"):
                        raise CancelledBeforeSubmit()
                receipt = manager.submit_job(identifier, files, path.parent, before_submit=check)
            else:
                # Never redispatch after a restart inside the submission window.
                raise ValueError("Incomplete receipt")
            expected = f"{profile['storage']['scratchRoot'].rstrip('/')}/{profile['ownerId']}/{identifier}"
            if (receipt.get("state") != "submitted" or receipt.get("kind") != "md-qualification"
                    or receipt["calculationId"] != identifier
                    or receipt["scheduler"] != profile["scheduler"] or receipt["profileSha256"] != checksum
                    or receipt["allocation"] != allocation or receipt["remoteWorkDir"] != expected
                    or receipt.get("acceptedSha256") != digest(canonical(payload))
                    or receipt["inputSha256"] != digest(files["staged.json"])):
                raise ValueError("Receipt identity mismatch")
            manager.calculation_id, manager.md_receipt = identifier, receipt
            number = job_id(receipt["schedulerJobId"], manager.scheduler)
            self._save(row, state="polling", jobNumber=number.split(".")[0])
            status = manager.poll_job(number)
            self._save(row, schedulerState=status["state"], message="")
            if not status["terminal"]:
                if row.get("cancelRequested"):
                    manager.cancel_job(receipt, path)
                return
            if row.get("cancelRequested"):
                return self._save(row, state="cancelled", message="Job ended. MD remains disabled.")
            if not manager._successful_exit(status):
                return self._save(row, state="failed", message="Check MPI, Python, OVITO and LAMMPS on the allocated node.")
            self._save(row, state="collecting")
            result = manager.harvest_completed(number, expected, work / "results")
            if result["state"] == "running":
                return
            if result.get("science") != "verified" or not result.get("manifestValidated"):
                return self._save(row, state="failed", message="The result checksum or argon check failed.",
                                  transfer=result.get("transfer", "unverified"), science=result.get("science", "failed"))
            evidence = result["evidence"]
            runtime = runtime_manifest(work / "results" / "lammps-help.txt", evidence["environment"]["architecture"])
            with self.services.table.atomic():
                if self.store._get(row["SK"]).get("cancelRequested"):
                    return self._save(row, state="cancelled")
                return self._save(row, state="ready", environmentSha256=evidence["environmentSha256"],
                                  architecture=runtime["architecture"], lammpsVersion=runtime["lammpsVersion"],
                                  runtimeManifest=runtime, transfer="verified", science="verified")
        except CancelledBeforeSubmit:
            return self._save(row, state="cancelled")
        except HpcSshError:
            if receipt or recovering and path.is_file():
                return self._save(row, state="polling", message="Reconnecting with the existing receipt.")
            if recovering or path.exists():
                return self._save(row, state="reconcile", message="Check the scheduler before retrying.")
            return self._save(row, state="failed", message="SSH staging failed before scheduler submission.")
        except (HpcError, ApiError, KeyError, OSError, TypeError, AttributeError, ValueError, IndexError):
            uncertain = (recovering or path.exists()) and row["state"] != "collecting"
            return self._save(row, state="reconcile" if uncertain else "failed",
                message="Review the saved scheduler receipt. No automatic retry." if uncertain else "The cluster check could not be verified.")
