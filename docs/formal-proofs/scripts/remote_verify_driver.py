#!/usr/bin/env python3
"""Remote Colab verification driver for AlayaFormal (Lean 4 + Mathlib4).

Executed inside a Google Colab High-RAM CPU runtime via `colab exec`.
Enforces:
- Workspace path containment under `/content/alaya-formal-*`;
- Pinned `elan` release tag (`v4.0.0`) bootstrap;
- Git HEAD revision parity AND clean tracked working-tree verification (`git status --porcelain --untracked-files=no`)
  of every dependency in `.lake/packages/*` against `lake-manifest.json` (with automatic quarantine of
  any mismatched/dirty package directory before `lake exe cache get`);
- Explicit provenance disclosure for trusted external precompiled Mathlib `.olean` cache artifacts;
- Exact pre-build & post-build source manifest SHA-256 parity and per-execution attempt receipt binding.
"""

from __future__ import annotations

import hashlib
import json
import os
import pathlib
import shutil
import stat
import subprocess
import sys
import tarfile
import time

SHARED_BASE_WORKSPACE = pathlib.Path("/content/alaya-formal-workspace")
ALLOWED_WORKSPACE_PREFIX = "/content/alaya-formal-"
PINNED_ELAN_INIT_URL = "https://raw.githubusercontent.com/leanprover/elan/v4.0.0/elan-init.sh"
ACQUIRED_MATHLIB_PROVENANCE = (
    "acquired_by_driver_via_lake_exe_cache_get "
    "(retained acquisition record present; clean git checkouts in .lake/packages/* verified against lake-manifest.json)"
)
UNVERIFIED_REUSED_MATHLIB_PROVENANCE = (
    "prepopulated_external_olean_cache:origin_unverified_by_driver "
    "(trusted external precompiled .olean directory reused without retained driver acquisition record; "
    "clean git checkouts in .lake/packages/* verified against lake-manifest.json)"
)


def file_sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def measure_remote_executed_driver_sha256() -> tuple[str, bool]:
    driver_file = globals().get("__file__")
    if driver_file:
        p = pathlib.Path(driver_file)
        if p.is_file():
            return file_sha256(p), True
    return "", False


def assert_safe_workspace(workspace: pathlib.Path) -> pathlib.Path:
    resolved = pathlib.Path(os.path.normpath(str(workspace)))
    if not str(resolved).startswith(ALLOWED_WORKSPACE_PREFIX) or resolved == pathlib.Path("/content"):
        raise RuntimeError(f"Refusing unsafe workspace path outside {ALLOWED_WORKSPACE_PREFIX}*: {resolved}")
    return resolved


def list_tracked_package_files(root: pathlib.Path) -> list[str]:
    rels: list[str] = []
    for fixed in ("lean-toolchain", "lakefile.toml", "lake-manifest.json", "AlayaFormal.lean"):
        p = root / fixed
        if p.is_file():
            rels.append(fixed)
    pkg_dir = root / "AlayaFormal"
    if pkg_dir.is_dir():
        for p in pkg_dir.rglob("*.lean"):
            if p.is_file():
                rels.append(p.relative_to(root).as_posix())
    rels.sort()
    return rels


def compute_source_tree_sha256(root: pathlib.Path) -> tuple[str, dict[str, str]]:
    file_hashes: dict[str, str] = {}
    acc = hashlib.sha256()
    for rel in list_tracked_package_files(root):
        digest = file_sha256(root / rel)
        file_hashes[rel] = digest
        acc.update(f"{rel}\0{digest}\n".encode("utf-8"))
    return acc.hexdigest(), file_hashes


def run_streaming(cmd: list[str], cwd: pathlib.Path, env: dict[str, str], log_lines: list[str]) -> int:
    banner = f"$ {' '.join(cmd)}\n"
    print(banner, end="", flush=True)
    log_lines.append(banner)
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )
    assert proc.stdout is not None
    for line in proc.stdout:
        print(line, end="", flush=True)
        log_lines.append(line)
    return proc.wait()


def read_mem_total_gib() -> float:
    try:
        for line in pathlib.Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
            if line.startswith("MemTotal:"):
                kib = int(line.split()[1])
                return round(kib / (1024.0 * 1024.0), 2)
    except OSError:
        pass
    return 0.0


def ensure_elan(env: dict[str, str], log_lines: list[str]) -> pathlib.Path:
    elan_bin = pathlib.Path.home() / ".elan" / "bin"
    if not (elan_bin / "elan").exists():
        rc = run_streaming(
            [
                "bash",
                "-lc",
                f"curl -sSfL {PINNED_ELAN_INIT_URL} | sh -s -- -y --default-toolchain none",
            ],
            cwd=pathlib.Path("/content"),
            env=env,
            log_lines=log_lines,
        )
        if rc != 0:
            raise RuntimeError(f"elan bootstrap failed with exit code {rc}")
    return elan_bin


def sync_workspace_incrementally(staging: pathlib.Path, workspace: pathlib.Path, force_clean: bool) -> list[str]:
    safe_ws = assert_safe_workspace(workspace)
    if force_clean and safe_ws.exists():
        shutil.rmtree(safe_ws)
    safe_ws.mkdir(parents=True, exist_ok=True)

    staging_files = set(list_tracked_package_files(staging))
    existing_files = set(list_tracked_package_files(safe_ws))
    changed: list[str] = []

    for stale in sorted(existing_files - staging_files):
        target = safe_ws / stale
        if target.exists():
            target.unlink()
            changed.append(f"deleted:{stale}")

    for rel in sorted(staging_files):
        src = staging / rel
        dst = safe_ws / rel
        if dst.is_file() and file_sha256(src) == file_sha256(dst):
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        changed.append(f"updated:{rel}")

    return changed


ACQUISITION_RECORD_PREFIX = ".mathlib-cache-acquired-"


def path_lexists(target: pathlib.Path) -> bool:
    try:
        target.lstat()
        return True
    except FileNotFoundError:
        return False


def has_symlink_or_special_under(root: pathlib.Path) -> bool:
    try:
        root_st = root.lstat()
    except FileNotFoundError:
        return False
    except OSError:
        return True
    if not stat.S_ISDIR(root_st.st_mode):
        return True
    stack = [str(root)]
    while stack:
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for entry in it:
                    st = entry.stat(follow_symlinks=False)
                    if stat.S_ISDIR(st.st_mode):
                        stack.append(entry.path)
                    elif not stat.S_ISREG(st.st_mode):
                        return True
        except OSError:
            return True
    return False


def verify_packages_match_manifest(
    packages_dir: pathlib.Path, manifest_path: pathlib.Path
) -> tuple[bool, bool, dict[str, str]]:
    """Verify every git dependency in `lake-manifest.json` exists in `packages_dir` at the exact
    pinned commit SHA, has zero tracked or unexpected untracked working-tree files, contains zero
    symlinks or special files anywhere in the package directory or `.lake` build trees, and has no
    unexpected extra package entries."""
    if not packages_dir.is_dir():
        return False, False, {}
    try:
        real_packages_dir = packages_dir.resolve(strict=True)
    except OSError:
        return False, False, {}
    if not real_packages_dir.is_dir():
        return False, False, {}
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    pkgs = manifest.get("packages") or []
    if not pkgs:
        return False, False, {}
    expected_names: set[str] = set()
    observed: dict[str, str] = {}
    for entry in pkgs:
        name = entry.get("name")
        expected_rev = entry.get("rev")
        if not name or not expected_rev:
            return False, False, observed
        expected_names.add(name)
        repo_dir = real_packages_dir / name
        if (
            repo_dir.is_symlink()
            or not repo_dir.is_dir()
            or (repo_dir / ".git").is_symlink()
            or not (repo_dir / ".git").exists()
            or has_symlink_or_special_under(repo_dir / ".lake")
        ):
            return False, False, observed
        try:
            head_rev = subprocess.check_output(
                ["git", "-C", str(repo_dir), "rev-parse", "HEAD"],
                stderr=subprocess.DEVNULL,
                text=True,
            ).strip()
            porcelain_lines = [
                ln
                for ln in subprocess.check_output(
                    ["git", "-C", str(repo_dir), "status", "--porcelain", "--untracked-files=normal"],
                    stderr=subprocess.DEVNULL,
                    text=True,
                ).splitlines()
                if ln.strip() not in ("?? .lake/", "?? .lake")
            ]
        except subprocess.CalledProcessError:
            return False, False, observed
        observed[name] = head_rev
        if head_rev != expected_rev:
            return False, False, observed
        if porcelain_lines:
            return False, False, observed
    present_dirs: set[str] = set()
    for p in real_packages_dir.iterdir():
        try:
            st = p.lstat()
        except OSError:
            return False, False, observed
        if stat.S_ISLNK(st.st_mode):
            return False, False, observed
        if stat.S_ISDIR(st.st_mode):
            present_dirs.add(p.name)
        elif not (
            p.is_file()
            and stat.S_ISREG(st.st_mode)
            and p.name.startswith(ACQUISITION_RECORD_PREFIX)
            and p.name.endswith(".json")
        ):
            return False, False, observed
    if present_dirs != expected_names:
        return False, False, observed
    mathlib_lib = real_packages_dir / "mathlib" / ".lake" / "build" / "lib" / "lean"
    if not mathlib_lib.is_dir():
        return False, True, observed
    try:
        if mathlib_lib.resolve(strict=True) != mathlib_lib:
            return False, False, observed
    except OSError:
        return False, False, observed
    return True, True, observed


def remove_path_strict(target: pathlib.Path) -> None:
    try:
        st = target.lstat()
    except FileNotFoundError:
        return
    if stat.S_ISDIR(st.st_mode):
        shutil.rmtree(target)
    else:
        target.unlink()
    if path_lexists(target):
        raise RuntimeError(f"Failed to remove pre-existing path: {target}")


def purge_legacy_outer_acquisition_records(lake_dir: pathlib.Path) -> None:
    if not lake_dir.is_dir():
        return
    for legacy in lake_dir.glob(f"{ACQUISITION_RECORD_PREFIX}*"):
        remove_path_strict(legacy)


def packages_acquisition_record_path(pkgs_path: pathlib.Path, cache_key: str) -> pathlib.Path:
    real_pkgs = pkgs_path.resolve(strict=True)
    return real_pkgs / f"{ACQUISITION_RECORD_PREFIX}{cache_key}.json"


def resolve_reused_provenance(
    pkgs_path: pathlib.Path, cache_key: str, expected_revs: dict[str, str]
) -> str:
    try:
        record_path = packages_acquisition_record_path(pkgs_path, cache_key)
        st = record_path.lstat()
    except OSError:
        return UNVERIFIED_REUSED_MATHLIB_PROVENANCE
    if not stat.S_ISREG(st.st_mode) or not record_path.is_file() or record_path.is_symlink():
        return UNVERIFIED_REUSED_MATHLIB_PROVENANCE
    try:
        payload = json.loads(record_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return UNVERIFIED_REUSED_MATHLIB_PROVENANCE
    if (
        isinstance(payload, dict)
        and payload.get("cache_key") == cache_key
        and payload.get("command") == "lake exe cache get"
        and payload.get("package_revs") == expected_revs
        and isinstance(payload.get("attempt_id"), str)
        and bool(payload.get("attempt_id"))
    ):
        return ACQUIRED_MATHLIB_PROVENANCE
    return UNVERIFIED_REUSED_MATHLIB_PROVENANCE


def quarantine_invalid_packages_dir(pkgs_path: pathlib.Path, attempt_id: str, log_lines: list[str]) -> None:
    purge_legacy_outer_acquisition_records(pkgs_path.parent)
    try:
        st = pkgs_path.lstat()
    except FileNotFoundError:
        return
    if not stat.S_ISDIR(st.st_mode):
        pkgs_path.unlink()
    else:
        quarantine_target = pathlib.Path(f"/tmp/alaya-formal-quarantine-pkgs-{attempt_id}-{time.time_ns()}")
        msg = f"[remote-verify] Quarantining mismatched/dirty package directory {pkgs_path} -> {quarantine_target}\n"
        print(msg, end="", flush=True)
        log_lines.append(msg)
        shutil.move(str(pkgs_path), str(quarantine_target))
        shutil.rmtree(quarantine_target, ignore_errors=True)
    if path_lexists(pkgs_path):
        raise RuntimeError(f"Failed to quarantine package directory: {pkgs_path}")


def scrub_clean_checkout_before_fresh_cache_get(ws_pkgs: pathlib.Path) -> None:
    """Remove all pre-existing package build artifacts, symlinks, ignored/untracked files,
    and provenance markers inside a verified-clean git package tree, asserting emptiness
    before `lake exe cache get` runs."""
    if ws_pkgs.is_symlink() or not ws_pkgs.is_dir():
        raise RuntimeError(f"Expected concrete packages directory for pre-acquisition scrub: {ws_pkgs}")
    for entry in list(ws_pkgs.iterdir()):
        if entry.name.startswith(ACQUISITION_RECORD_PREFIX):
            remove_path_strict(entry)
            continue
        if entry.is_symlink() or not entry.is_dir():
            raise RuntimeError(f"Unexpected non-directory or symlinked package entry: {entry}")
        pkg_lake = entry / ".lake"
        if pkg_lake.exists() or pkg_lake.is_symlink():
            remove_path_strict(pkg_lake)
        subprocess.check_call(
            ["git", "-C", str(entry), "clean", "-ffdx", "-q"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        rem_status = subprocess.check_output(
            ["git", "-C", str(entry), "status", "--porcelain", "--ignored"],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if rem_status or pkg_lake.exists() or pkg_lake.is_symlink():
            raise RuntimeError(f"Pre-existing artifacts survived scrub in package checkout: {entry}")
    if any(ws_pkgs.glob(f"{ACQUISITION_RECORD_PREFIX}*")):
        raise RuntimeError(f"Stale acquisition records survived scrub in {ws_pkgs}")


def ensure_shared_mathlib_cache(
    workspace: pathlib.Path,
    cache_key: str,
    attempt_id: str,
    env: dict[str, str],
    log_lines: list[str],
) -> tuple[bool, bool, bool, str, dict[str, str]]:
    lake_dir = workspace / ".lake"
    lake_dir.mkdir(parents=True, exist_ok=True)
    shared_lake_dir = SHARED_BASE_WORKSPACE / ".lake"
    purge_legacy_outer_acquisition_records(lake_dir)
    purge_legacy_outer_acquisition_records(shared_lake_dir)

    manifest_path = workspace / "lake-manifest.json"
    sentinel = lake_dir / f".mathlib-cache-ready-{cache_key}"

    shared_pkgs = shared_lake_dir / "packages"
    if workspace != SHARED_BASE_WORKSPACE:
        ws_pkgs = lake_dir / "packages"
        ok_shared, clean_shared, revs_shared = verify_packages_match_manifest(shared_pkgs, manifest_path)
        if not (ok_shared and clean_shared):
            for cand_pkgs in sorted(SHARED_BASE_WORKSPACE.parent.glob("alaya-formal-ws-*/.lake/packages")):
                if not cand_pkgs.is_symlink():
                    purge_legacy_outer_acquisition_records(cand_pkgs.parent)
                    ok_cand, clean_cand, _ = verify_packages_match_manifest(cand_pkgs, manifest_path)
                    if ok_cand and clean_cand:
                        quarantine_invalid_packages_dir(shared_pkgs, attempt_id, log_lines)
                        shared_pkgs.parent.mkdir(parents=True, exist_ok=True)
                        shutil.move(str(cand_pkgs), str(shared_pkgs))
                        os.symlink(str(shared_pkgs), str(cand_pkgs))
                        ok_shared, clean_shared, revs_shared = verify_packages_match_manifest(
                            shared_pkgs, manifest_path
                        )
                        break
        if ok_shared and clean_shared:
            if ws_pkgs.is_symlink() and pathlib.Path(os.readlink(ws_pkgs)) != shared_pkgs:
                ws_pkgs.unlink()
            elif ws_pkgs.exists() and not ws_pkgs.is_symlink():
                quarantine_invalid_packages_dir(ws_pkgs, attempt_id, log_lines)
            if not ws_pkgs.exists() and not ws_pkgs.is_symlink():
                os.symlink(str(shared_pkgs), str(ws_pkgs))
            ok_ws, clean_ws, revs_ws = verify_packages_match_manifest(ws_pkgs, manifest_path)
            if ok_ws and clean_ws:
                sentinel.write_text(cache_key + "\n", encoding="utf-8")
                return True, True, True, resolve_reused_provenance(ws_pkgs, cache_key, revs_ws), revs_ws
        if ws_pkgs.is_symlink():
            ws_pkgs.unlink()

    ws_pkgs = lake_dir / "packages"
    ok_existing, clean_existing, revs_existing = verify_packages_match_manifest(ws_pkgs, manifest_path)
    if ok_existing and clean_existing:
        sentinel.write_text(cache_key + "\n", encoding="utf-8")
        return True, True, True, resolve_reused_provenance(ws_pkgs, cache_key, revs_existing), revs_existing

    if sentinel.exists() or sentinel.is_symlink():
        remove_path_strict(sentinel)
    for root_sub_name in ("build", "cache"):
        root_sub = lake_dir / root_sub_name
        if root_sub.exists() or root_sub.is_symlink():
            remove_path_strict(root_sub)
    if ws_pkgs.is_symlink() or (ws_pkgs.exists() and not clean_existing):
        quarantine_invalid_packages_dir(ws_pkgs, attempt_id, log_lines)
    elif ws_pkgs.exists():
        scrub_clean_checkout_before_fresh_cache_get(ws_pkgs)

    rc_cache = run_streaming(["lake", "exe", "cache", "get"], cwd=workspace, env=env, log_lines=log_lines)
    if rc_cache != 0:
        raise RuntimeError(f"`lake exe cache get` failed with exit code {rc_cache}")

    ok_post, clean_post, revs_post = verify_packages_match_manifest(ws_pkgs, manifest_path)
    if not (ok_post and clean_post):
        raise RuntimeError(
            f"Post-cache package revisions/cleanliness did not match lake-manifest.json: "
            f"ok={ok_post} clean={clean_post} revs={revs_post}"
        )
    acq_payload = json.dumps(
        {
            "attempt_id": attempt_id,
            "cache_key": cache_key,
            "command": "lake exe cache get",
            "package_revs": revs_post,
        },
        indent=2,
    ) + "\n"
    packages_acquisition_record_path(ws_pkgs, cache_key).write_text(acq_payload, encoding="utf-8")
    if workspace != SHARED_BASE_WORKSPACE and not ws_pkgs.is_symlink():
        ok_sh_post, clean_sh_post, _ = verify_packages_match_manifest(shared_pkgs, manifest_path)
        if not (ok_sh_post and clean_sh_post):
            quarantine_invalid_packages_dir(shared_pkgs, attempt_id, log_lines)
            shared_pkgs.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(ws_pkgs), str(shared_pkgs))
            os.symlink(str(shared_pkgs), str(ws_pkgs))
    sentinel.write_text(cache_key + "\n", encoding="utf-8")
    return False, True, True, ACQUIRED_MATHLIB_PROVENANCE, revs_post


def main() -> int:
    t0 = time.monotonic()
    invocation_id = os.environ.get("INVOCATION_ID", "").strip()
    attempt_id = os.environ.get("ATTEMPT_ID", "").strip()
    attempt_number = int(os.environ.get("ATTEMPT_NUMBER", "1").strip() or "1")
    scripts_sha = os.environ.get("VERIFIER_SCRIPTS_SHA256", "").strip()
    expected_driver_sha = os.environ.get("EXPECTED_DRIVER_SHA256", "").strip()
    executed_driver_sha, driver_measured_remotely = measure_remote_executed_driver_sha256()
    expected_sha = os.environ.get("EXPECTED_SOURCE_SHA256", "").strip()
    git_head_sha = os.environ.get("GIT_HEAD_SHA", "unknown").strip()
    force_clean = os.environ.get("FORCE_CLEAN", "0").strip() == "1"
    worktree_tag = os.environ.get("WORKTREE_TAG", "main").strip() or "main"
    module_only = os.environ.get("MODULE_ONLY", "").strip()

    workspace = assert_safe_workspace(
        pathlib.Path(os.environ.get("REMOTE_WORKSPACE", str(SHARED_BASE_WORKSPACE)))
    )
    sync_archive = pathlib.Path(os.environ.get("REMOTE_SYNC_TAR", "/tmp/alaya-formal-sync.tar.gz"))
    staging_dir = pathlib.Path(f"/tmp/alaya-formal-staging-{attempt_id or worktree_tag}")
    report_path = pathlib.Path(os.environ.get("REMOTE_REPORT", "/content/alaya-formal-verify-report.json"))
    build_log_path = pathlib.Path(os.environ.get("REMOTE_LOG", "/content/alaya-formal-build.log"))
    audit_json_path = pathlib.Path(os.environ.get("REMOTE_AUDIT", "/content/alaya-formal-audit.json"))

    log_lines: list[str] = []

    if not expected_sha or not attempt_id or not invocation_id:
        print("ERROR: EXPECTED_SOURCE_SHA256, INVOCATION_ID, and ATTEMPT_ID are required", file=sys.stderr)
        return 2
    if not driver_measured_remotely or (expected_driver_sha and executed_driver_sha != expected_driver_sha):
        print(
            f"ERROR: remote executed driver SHA-256 verification failed "
            f"(remote={driver_measured_remotely}, expected={expected_driver_sha}, got={executed_driver_sha})",
            file=sys.stderr,
        )
        return 2
    if not sync_archive.is_file():
        print(f"ERROR: sync archive missing at {sync_archive}", file=sys.stderr)
        return 2

    if staging_dir.exists():
        shutil.rmtree(staging_dir)
    staging_dir.mkdir(parents=True, exist_ok=True)
    try:
        with tarfile.open(sync_archive, "r:gz") as tf:
            tf.extractall(staging_dir, filter="data")

        staging_sha, _ = compute_source_tree_sha256(staging_dir)
        if staging_sha != expected_sha:
            print(
                f"ERROR: staging SHA-256 mismatch (expected {expected_sha}, got {staging_sha})",
                file=sys.stderr,
            )
            return 2

        changed_files = sync_workspace_incrementally(staging_dir, workspace, force_clean=force_clean)
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)
        if sync_archive.exists():
            sync_archive.unlink()

    pre_sha, file_hashes = compute_source_tree_sha256(workspace)
    if pre_sha != expected_sha:
        print(
            f"ERROR: workspace pre-build SHA-256 mismatch (expected {expected_sha}, got {pre_sha})",
            file=sys.stderr,
        )
        return 2

    env = os.environ.copy()
    elan_bin = ensure_elan(env, log_lines)
    env["PATH"] = f"{elan_bin}:{env.get('PATH', '')}"

    toolchain_text = (workspace / "lean-toolchain").read_text(encoding="utf-8").strip()
    manifest_sha = file_sha256(workspace / "lake-manifest.json")
    cache_key = hashlib.sha256(f"{toolchain_text}\0{manifest_sha}".encode("utf-8")).hexdigest()[:16]
    lake_dir = workspace / ".lake"

    try:
        cache_reused, deps_verified, deps_clean, olean_provenance, pkg_revs = ensure_shared_mathlib_cache(
            workspace, cache_key, attempt_id, env, log_lines
        )
    except RuntimeError as exc:
        build_log_path.write_text("".join(log_lines), encoding="utf-8")
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    lake_ver = subprocess.check_output(["lake", "--version"], cwd=str(workspace), env=env, text=True).strip()
    lean_ver = subprocess.check_output(["lean", "--version"], cwd=str(workspace), env=env, text=True).strip()

    if audit_json_path.exists():
        audit_json_path.unlink()

    audit_rc: int | None
    if module_only:
        build_rc = run_streaming(
            ["lake", "build", module_only],
            cwd=workspace,
            env=env,
            log_lines=log_lines,
        )
        audit_rc = None
        audit_payload = {"status": "SKIPPED_MODULE_ONLY", "module": module_only}
    else:
        build_rc = run_streaming(
            ["lake", "build", "AlayaFormal", "audit-axioms"],
            cwd=workspace,
            env=env,
            log_lines=log_lines,
        )
        audit_rc = -1
        audit_payload = None
        if build_rc == 0:
            audit_rc = run_streaming(
                ["lake", "exe", "audit-axioms", "--json", str(audit_json_path)],
                cwd=workspace,
                env=env,
                log_lines=log_lines,
            )
            if audit_json_path.is_file():
                audit_payload = json.loads(audit_json_path.read_text(encoding="utf-8"))
                audit_json_path.unlink()

    post_sha, _ = compute_source_tree_sha256(workspace)
    wall_s = round(time.monotonic() - t0, 3)
    build_log_path.write_text("".join(log_lines), encoding="utf-8")

    if module_only:
        ok = (
            build_rc == 0
            and deps_verified
            and deps_clean
            and pre_sha == expected_sha
            and post_sha == expected_sha
        )
    else:
        ok = (
            build_rc == 0
            and audit_rc == 0
            and deps_verified
            and deps_clean
            and pre_sha == expected_sha
            and post_sha == expected_sha
            and audit_payload is not None
            and audit_payload.get("status") == "PASS"
        )

    report = {
        "overall_status": "PASS" if ok else "FAIL",
        "invocation_id": invocation_id,
        "attempt_id": attempt_id,
        "attempt_number": attempt_number,
        "verifier_scripts_sha256": scripts_sha,
        "executed_driver_sha256": executed_driver_sha,
        "executed_driver_measured_remotely": driver_measured_remotely,
        "worktree_tag": worktree_tag,
        "workspace": str(workspace),
        "module_only": module_only or None,
        "git_head_sha": git_head_sha,
        "expected_source_sha256": expected_sha,
        "pre_build_source_sha256": pre_sha,
        "post_build_source_sha256": post_sha,
        "file_count": len(file_hashes),
        "file_hashes": file_hashes,
        "synced_changes": changed_files,
        "mathlib_cache_reused": cache_reused,
        "dependency_revisions_verified": deps_verified,
        "dependency_worktrees_clean": deps_clean,
        "validated_package_revs": pkg_revs,
        "mathlib_olean_present": (lake_dir / "packages" / "mathlib" / ".lake" / "build").is_dir(),
        "mathlib_olean_provenance": olean_provenance,
        "lean_toolchain": toolchain_text,
        "lean_version": lean_ver,
        "lake_version": lake_ver,
        "hardware": {
            "cpu_count": os.cpu_count(),
            "mem_total_gib": read_mem_total_gib(),
        },
        "build_exit_code": build_rc,
        "audit_exit_code": audit_rc,
        "wall_seconds": wall_s,
        "audit": audit_payload,
    }
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(
        f"[remote-verify] invocation={invocation_id[:12]} attempt={attempt_id[:12]} (#{attempt_number}) "
        f"tag={worktree_tag} status={report['overall_status']} "
        f"build_rc={build_rc} audit_rc={audit_rc} deps_ok={deps_verified} deps_clean={deps_clean} "
        f"sha256={post_sha[:16]}... wall={wall_s}s",
        flush=True,
    )
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
