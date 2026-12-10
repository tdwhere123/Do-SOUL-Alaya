#!/usr/bin/env python3
"""Remote Colab verification driver for AlayaFormal (Lean 4 + Mathlib4).

Executed inside a Google Colab High-RAM CPU runtime via `colab exec`.
Supports isolated per-worktree remote workspaces sharing `/content/alaya-formal-workspace/.lake/packages`
via symlink so parallel worktree agents never overwrite each other's Lean files or `.lake/build/`
outputs while reusing all 9,117 precompiled Mathlib `.olean` artifacts at zero disk/network cost.
"""

from __future__ import annotations

import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tarfile
import time

SHARED_BASE_WORKSPACE = pathlib.Path("/content/alaya-formal-workspace")


def file_sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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
                "curl -sSf https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh "
                "| sh -s -- -y --default-toolchain none",
            ],
            cwd=pathlib.Path("/content"),
            env=env,
            log_lines=log_lines,
        )
        if rc != 0:
            raise RuntimeError(f"elan bootstrap failed with exit code {rc}")
    return elan_bin


def sync_workspace_incrementally(staging: pathlib.Path, workspace: pathlib.Path, force_clean: bool) -> list[str]:
    if force_clean and workspace.exists():
        shutil.rmtree(workspace)
    workspace.mkdir(parents=True, exist_ok=True)

    staging_files = set(list_tracked_package_files(staging))
    existing_files = set(list_tracked_package_files(workspace))
    changed: list[str] = []

    for stale in sorted(existing_files - staging_files):
        target = workspace / stale
        if target.exists():
            target.unlink()
            changed.append(f"deleted:{stale}")

    for rel in sorted(staging_files):
        src = staging / rel
        dst = workspace / rel
        if dst.is_file() and file_sha256(src) == file_sha256(dst):
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        changed.append(f"updated:{rel}")

    return changed


def ensure_shared_mathlib_cache(
    workspace: pathlib.Path, cache_key: str, env: dict[str, str], log_lines: list[str]
) -> bool:
    lake_dir = workspace / ".lake"
    lake_dir.mkdir(parents=True, exist_ok=True)
    sentinel = lake_dir / f".mathlib-cache-ready-{cache_key}"

    if workspace != SHARED_BASE_WORKSPACE:
        shared_pkgs = SHARED_BASE_WORKSPACE / ".lake" / "packages"
        ws_pkgs = lake_dir / "packages"
        if (shared_pkgs / "mathlib" / ".lake" / "build" / "lib").is_dir():
            if not ws_pkgs.exists() and not ws_pkgs.is_symlink():
                os.symlink(str(shared_pkgs), str(ws_pkgs))
            sentinel.write_text(cache_key + "\n", encoding="utf-8")
            return True

    cache_reused = sentinel.is_file() or (
        (lake_dir / "packages" / "mathlib" / ".lake" / "build" / "lib").is_dir()
    )
    if not cache_reused:
        rc_cache = run_streaming(["lake", "exe", "cache", "get"], cwd=workspace, env=env, log_lines=log_lines)
        if rc_cache != 0:
            raise RuntimeError(f"`lake exe cache get` failed with exit code {rc_cache}")
        sentinel.write_text(cache_key + "\n", encoding="utf-8")
    elif not sentinel.is_file():
        sentinel.write_text(cache_key + "\n", encoding="utf-8")
    return cache_reused


def main() -> int:
    t0 = time.monotonic()
    expected_sha = os.environ.get("EXPECTED_SOURCE_SHA256", "").strip()
    git_head_sha = os.environ.get("GIT_HEAD_SHA", "unknown").strip()
    force_clean = os.environ.get("FORCE_CLEAN", "0").strip() == "1"
    worktree_tag = os.environ.get("WORKTREE_TAG", "main").strip() or "main"
    module_only = os.environ.get("MODULE_ONLY", "").strip()

    workspace = pathlib.Path(os.environ.get("REMOTE_WORKSPACE", str(SHARED_BASE_WORKSPACE)))
    sync_archive = pathlib.Path(os.environ.get("REMOTE_SYNC_TAR", "/tmp/alaya-formal-sync.tar.gz"))
    staging_dir = pathlib.Path(f"/tmp/alaya-formal-staging-{worktree_tag}")
    report_path = pathlib.Path(os.environ.get("REMOTE_REPORT", "/content/alaya-formal-verify-report.json"))
    build_log_path = pathlib.Path(os.environ.get("REMOTE_LOG", "/content/alaya-formal-build.log"))
    audit_json_path = pathlib.Path(os.environ.get("REMOTE_AUDIT", "/content/alaya-formal-audit.json"))

    log_lines: list[str] = []

    if not expected_sha:
        print("ERROR: EXPECTED_SOURCE_SHA256 is required", file=sys.stderr)
        return 2
    if not sync_archive.is_file():
        print(f"ERROR: sync archive missing at {sync_archive}", file=sys.stderr)
        return 2

    if staging_dir.exists():
        shutil.rmtree(staging_dir)
    staging_dir.mkdir(parents=True, exist_ok=True)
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
        cache_reused = ensure_shared_mathlib_cache(workspace, cache_key, env, log_lines)
    except RuntimeError as exc:
        build_log_path.write_text("".join(log_lines), encoding="utf-8")
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    lake_ver = subprocess.check_output(["lake", "--version"], cwd=str(workspace), env=env, text=True).strip()
    lean_ver = subprocess.check_output(["lean", "--version"], cwd=str(workspace), env=env, text=True).strip()

    if audit_json_path.exists():
        audit_json_path.unlink()

    if module_only:
        build_rc = run_streaming(
            ["lake", "build", module_only],
            cwd=workspace,
            env=env,
            log_lines=log_lines,
        )
        audit_rc = 0 if build_rc == 0 else -1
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

    post_sha, _ = compute_source_tree_sha256(workspace)
    wall_s = round(time.monotonic() - t0, 3)
    build_log_path.write_text("".join(log_lines), encoding="utf-8")

    if module_only:
        ok = build_rc == 0 and pre_sha == expected_sha and post_sha == expected_sha
    else:
        ok = (
            build_rc == 0
            and audit_rc == 0
            and pre_sha == expected_sha
            and post_sha == expected_sha
            and audit_payload is not None
            and audit_payload.get("status") == "PASS"
        )

    report = {
        "overall_status": "PASS" if ok else "FAIL",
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
        "mathlib_olean_present": (lake_dir / "packages" / "mathlib" / ".lake" / "build").is_dir(),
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
        f"[remote-verify] tag={worktree_tag} status={report['overall_status']} build_rc={build_rc} "
        f"audit_rc={audit_rc} sha256={post_sha[:16]}... wall={wall_s}s",
        flush=True,
    )
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
