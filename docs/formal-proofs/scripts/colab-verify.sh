#!/usr/bin/env bash
# Remote verification orchestrator for AlayaFormal (Lean 4 + Mathlib4) on Google Colab High-RAM CPU.
# Strictly forbids local Lean/Elan/Lake execution; all compilation and transitive axiom audits run remotely.
# Hardened against fail-open locking, stale remote receipts, disappearing source/driver snapshots,
# retry attempt-ID collisions, and dirty or mismatched dependency checkouts.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FORMAL_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${FORMAL_ROOT}/../.." && pwd)"

SUBCOMMAND="verify"
if [[ $# -gt 0 && "$1" != --* ]]; then
  SUBCOMMAND="$1"
  shift
fi

COLAB_BIN="${COLAB_BIN:-colab}"
COLAB_SESSION="${COLAB_SESSION:-alaya-lean4-formal}"
COLAB_CONFIG="${COLAB_CONFIG:-/tmp/alaya-formal-colab-sessions.json}"
ARTIFACT_DIR="${FORMAL_ROOT}/.colab-artifacts"
EPHEMERAL=0
FORCE_CLEAN=0
MODULE_ONLY=""
WORKTREE_TAG_OVERRIDE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --session|-s)
      COLAB_SESSION="$2"
      shift 2
      ;;
    --config)
      COLAB_CONFIG="$2"
      shift 2
      ;;
    --artifact-dir)
      ARTIFACT_DIR="$2"
      shift 2
      ;;
    --module|-m)
      MODULE_ONLY="$2"
      shift 2
      ;;
    --worktree-tag)
      WORKTREE_TAG_OVERRIDE="$2"
      shift 2
      ;;
    --ephemeral|--stop-after)
      EPHEMERAL=1
      shift
      ;;
    --clean)
      FORCE_CLEAN=1
      shift
      ;;
    --help|-h)
      cat <<'EOF'
Usage: docs/formal-proofs/scripts/colab-verify.sh [verify|status|stop] [OPTIONS]

Commands:
  verify      Sync Lean sources to Colab High-RAM CPU, run incremental `lake build`
              and `lake exe audit-axioms`, verify source SHA-256 & attempt-ID parity, and download logs.
  status      Show active Colab session status and compute-unit usage.
  stop        Stop and release the dedicated Colab session ($COLAB_SESSION only).

Options:
  -s, --session NAME      Colab session name (default: alaya-lean4-formal)
  --config PATH           Isolated Colab session state file (default: /tmp/alaya-formal-colab-sessions.json)
  --artifact-dir PATH     Local output directory for downloaded logs and audit JSON
  -m, --module TARGET     Fast single-module check (`lake build TARGET`, skips full root axiom audit)
  --ephemeral             Automatically stop and release the Colab session upon script exit
  --clean                 Force a clean remote workspace rebuild
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

if ! command -v "${COLAB_BIN}" >/dev/null 2>&1; then
  echo "ERROR: Google Colab CLI ('${COLAB_BIN}') not found in PATH." >&2
  echo "Install via: uv tool install google-colab-cli" >&2
  exit 2
fi

colab_cmd() {
  timeout 60 "${COLAB_BIN}" --config "${COLAB_CONFIG}" "$@"
}

SESSION_SAFE="$(printf '%s' "${COLAB_SESSION}" | tr -cs 'A-Za-z0-9_.-' '_')"
LOCK_FILE="/tmp/alaya-formal-colab-${SESSION_SAFE}.lock"

stop_dedicated_session_locked() {
  if colab_cmd status -s "${COLAB_SESSION}" >/dev/null 2>&1; then
    echo "[colab-verify] Releasing Colab session '${COLAB_SESSION}'..."
    colab_cmd stop -s "${COLAB_SESSION}"
  else
    echo "[colab-verify] Session '${COLAB_SESSION}' is already stopped."
  fi
}

if [[ "${SUBCOMMAND}" == "stop" ]]; then
  exec 9>"${LOCK_FILE}"
  flock -w 300 9
  stop_dedicated_session_locked
  exit 0
fi

if [[ "${SUBCOMMAND}" == "status" ]]; then
  exec 9>"${LOCK_FILE}"
  flock -w 120 9
  colab_cmd sessions || true
  colab_cmd status -s "${COLAB_SESSION}" || true
  colab_cmd usage || true
  exit 0
fi

if [[ "${SUBCOMMAND}" != "verify" ]]; then
  echo "ERROR: Unknown subcommand '${SUBCOMMAND}' (expected verify, status, or stop)." >&2
  exit 2
fi

if [[ -n "${WORKTREE_TAG_OVERRIDE}" ]]; then
  WORKTREE_TAG="$(printf '%s' "${WORKTREE_TAG_OVERRIDE}" | tr -cs 'A-Za-z0-9_.-' '_')"
elif [[ "${FORMAL_ROOT}" == "/home/tdwhere/vibe/Do-SOUL-Alaya-formal-proofs/docs/formal-proofs" ]]; then
  WORKTREE_TAG="main"
else
  WORKTREE_TAG="wt-$(printf '%s' "${FORMAL_ROOT}" | sha256sum | cut -c1-10)"
fi

if [[ "${WORKTREE_TAG}" == "main" ]]; then
  REMOTE_WORKSPACE="/content/alaya-formal-workspace"
else
  REMOTE_WORKSPACE="/content/alaya-formal-ws-${WORKTREE_TAG}"
fi

# Acquire exclusive host-side session lock BEFORE snapshot/provisioning/cleanup.
# Fails closed (non-zero exit) if lock cannot be acquired within 900s.
exec 9>"${LOCK_FILE}"
if ! flock -w 900 9; then
  echo "ERROR: Timed out acquiring Colab session lock ${LOCK_FILE}" >&2
  exit 1
fi

INVOCATION_ID="$(python3 -c 'import uuid; print(uuid.uuid4().hex)')"
TMP_TAR="/tmp/alaya-formal-local-${INVOCATION_ID}.tar.gz"
TMP_WRAPPER="/tmp/alaya-formal-wrapper-${INVOCATION_ID}.sh"
TMP_DRIVER="/tmp/alaya-formal-driver-${INVOCATION_ID}.py"
TMP_BOOTSTRAP="/tmp/alaya-formal-boot-${INVOCATION_ID}.py"
ATTEMPT_ID=""
ATTEMPT_NUMBER=0

cleanup() {
  rm -f "${TMP_TAR}" "${TMP_WRAPPER}" "${TMP_DRIVER}" "${TMP_BOOTSTRAP}"
  if [[ "${EPHEMERAL}" -eq 1 ]]; then
    stop_dedicated_session_locked || true
  fi
}
trap cleanup EXIT

# Snapshot exact wrapper and driver bytes under lock, and generate a minimal remote file launcher
# so the remote Colab kernel executes the uploaded driver file from disk (giving an authentic remote `__file__` SHA-256).
cp "${SCRIPT_DIR}/colab-verify.sh" "${TMP_WRAPPER}"
cp "${SCRIPT_DIR}/remote_verify_driver.py" "${TMP_DRIVER}"
cat >"${TMP_BOOTSTRAP}" <<'PY'
import os, pathlib, runpy
p = pathlib.Path(os.environ["REMOTE_DRIVER_PATH"])
try:
    runpy.run_path(str(p), run_name="__main__")
finally:
    p.unlink(missing_ok=True)
PY

read -r VERIFIER_SCRIPTS_SHA256 DRIVER_FILE_SHA256 < <(python3 - "${TMP_WRAPPER}" "${TMP_DRIVER}" <<'PY'
import hashlib, pathlib, sys
wrapper_bytes = pathlib.Path(sys.argv[1]).read_bytes()
driver_bytes = pathlib.Path(sys.argv[2]).read_bytes()
wrapper_sha = hashlib.sha256(wrapper_bytes).hexdigest()
driver_sha = hashlib.sha256(driver_bytes).hexdigest()
acc = hashlib.sha256()
acc.update(f"colab-verify.sh\0{wrapper_sha}\n".encode("utf-8"))
acc.update(f"remote_verify_driver.py\0{driver_sha}\n".encode("utf-8"))
print(f"{acc.hexdigest()} {driver_sha}")
PY
)

LOCAL_SOURCE_SHA256="$(python3 - "${FORMAL_ROOT}" "${TMP_TAR}" <<'PY'
import hashlib, io, pathlib, sys, tarfile

root = pathlib.Path(sys.argv[1])
tar_out = pathlib.Path(sys.argv[2])

rels = []
for fixed in ("lean-toolchain", "lakefile.toml", "lake-manifest.json", "AlayaFormal.lean"):
    p = root / fixed
    if not p.is_file():
        raise SystemExit(f"Missing required package file: {p}")
    rels.append(fixed)

pkg_dir = root / "AlayaFormal"
if pkg_dir.is_dir():
    for p in pkg_dir.rglob("*.lean"):
        if p.is_file():
            rels.append(p.relative_to(root).as_posix())
rels.sort()

acc = hashlib.sha256()
with tarfile.open(tar_out, "w:gz") as tf:
    for rel in rels:
        full = root / rel
        # Fail closed if any enumerated source file disappears or mutates unpredictably during packing.
        data = full.read_bytes()
        mtime = int(full.stat().st_mtime)
        digest = hashlib.sha256(data).hexdigest()
        acc.update(f"{rel}\0{digest}\n".encode("utf-8"))
        ti = tarfile.TarInfo(name=rel)
        ti.size = len(data)
        ti.mtime = mtime
        ti.mode = 0o644
        tf.addfile(ti, io.BytesIO(data))

print(acc.hexdigest())
PY
)"

GIT_HEAD_SHA="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || echo "unknown")"
if [[ -n "$(git -C "${REPO_ROOT}" status --porcelain -- docs/formal-proofs 2>/dev/null || true)" ]]; then
  GIT_HEAD_SHA="${GIT_HEAD_SHA}-dirty"
fi

echo "[colab-verify] invocation=${INVOCATION_ID} tag=${WORKTREE_TAG} sha256=${LOCAL_SOURCE_SHA256} git=${GIT_HEAD_SHA}"

mkdir -p "${ARTIFACT_DIR}"
LOCAL_REPORT="${ARTIFACT_DIR}/latest-verify-report.json"
LOCAL_LOG="${ARTIFACT_DIR}/latest-build.log"
rm -f "${LOCAL_REPORT}" "${LOCAL_LOG}"

ensure_high_ram_cpu_session() {
  local status_out=""
  if status_out="$(colab_cmd status -s "${COLAB_SESSION}" 2>&1)"; then
    if [[ "${status_out}" == *"Hardware: CPU"* && "${status_out}" == *"Shape: High-RAM"* ]]; then
      if [[ "${status_out}" == *"Status: BUSY"* ]]; then
        echo "[colab-verify] Session '${COLAB_SESSION}' is BUSY from an interrupted run; restarting kernel (preserving /content cache)..."
        colab_cmd restart-kernel -s "${COLAB_SESSION}"
        status_out="$(colab_cmd status -s "${COLAB_SESSION}" 2>&1)"
      fi
      echo "[colab-verify] Reusing active High-RAM CPU session (${WORKTREE_TAG}): ${status_out}"
      return 0
    fi
    echo "ERROR: Existing session '${COLAB_SESSION}' shape mismatch (${status_out}); refusing automatic stop." >&2
    return 1
  fi
  echo "[colab-verify] Provisioning Google Colab High-RAM CPU session '${COLAB_SESSION}'..."
  colab_cmd new -s "${COLAB_SESSION}" --high-mem
  status_out="$(colab_cmd status -s "${COLAB_SESSION}")"
  echo "[colab-verify] Active session: ${status_out}"
  if [[ "${status_out}" != *"Hardware: CPU"* || "${status_out}" != *"Shape: High-RAM"* ]]; then
    echo "ERROR: Provisioned session is not High-RAM CPU: ${status_out}" >&2
    return 1
  fi
}

run_remote_attempt() {
  ATTEMPT_NUMBER=$((ATTEMPT_NUMBER + 1))
  ATTEMPT_ID="$(python3 -c 'import uuid; print(uuid.uuid4().hex)')"
  local remote_sync_tar="/tmp/alaya-formal-sync-${ATTEMPT_ID}.tar.gz"
  local remote_driver="/tmp/alaya-formal-driver-${ATTEMPT_ID}.py"
  local remote_report="/content/alaya-formal-verify-report-${ATTEMPT_ID}.json"
  local remote_log="/content/alaya-formal-build-${ATTEMPT_ID}.log"
  local remote_audit="/content/alaya-formal-audit-${ATTEMPT_ID}.json"

  rm -f "${LOCAL_REPORT}" "${LOCAL_LOG}"

  if ! ensure_high_ram_cpu_session; then
    return 1
  fi
  echo "[colab-verify] attempt=${ATTEMPT_ID} (#${ATTEMPT_NUMBER}) Uploading source bundle & driver snapshot to '${COLAB_SESSION}'..."
  if ! colab_cmd upload -s "${COLAB_SESSION}" "${TMP_TAR}" "${remote_sync_tar}"; then
    return 75
  fi
  if ! colab_cmd upload -s "${COLAB_SESSION}" "${TMP_DRIVER}" "${remote_driver}"; then
    colab_cmd rm -s "${COLAB_SESSION}" "${remote_sync_tar}" >/dev/null 2>&1 || true
    return 75
  fi

  local exec_rc=0
  timeout 600 "${COLAB_BIN}" --config "${COLAB_CONFIG}" exec --timeout 540 -s "${COLAB_SESSION}" \
    --env "INVOCATION_ID=${INVOCATION_ID}" \
    --env "ATTEMPT_ID=${ATTEMPT_ID}" \
    --env "ATTEMPT_NUMBER=${ATTEMPT_NUMBER}" \
    --env "VERIFIER_SCRIPTS_SHA256=${VERIFIER_SCRIPTS_SHA256}" \
    --env "EXPECTED_DRIVER_SHA256=${DRIVER_FILE_SHA256}" \
    --env "REMOTE_DRIVER_PATH=${remote_driver}" \
    --env "EXPECTED_SOURCE_SHA256=${LOCAL_SOURCE_SHA256}" \
    --env "GIT_HEAD_SHA=${GIT_HEAD_SHA}" \
    --env "FORCE_CLEAN=${FORCE_CLEAN}" \
    --env "WORKTREE_TAG=${WORKTREE_TAG}" \
    --env "REMOTE_WORKSPACE=${REMOTE_WORKSPACE}" \
    --env "REMOTE_SYNC_TAR=${remote_sync_tar}" \
    --env "REMOTE_REPORT=${remote_report}" \
    --env "REMOTE_LOG=${remote_log}" \
    --env "REMOTE_AUDIT=${remote_audit}" \
    --env "MODULE_ONLY=${MODULE_ONLY}" \
    -f "${TMP_BOOTSTRAP}" || exec_rc=$?

  colab_cmd rm -s "${COLAB_SESSION}" "${remote_driver}" >/dev/null 2>&1 || true

  local dl_report_ok=0
  if colab_cmd download -s "${COLAB_SESSION}" "${remote_report}" "${LOCAL_REPORT}" >/dev/null 2>&1; then
    dl_report_ok=1
  fi
  colab_cmd download -s "${COLAB_SESSION}" "${remote_log}" "${LOCAL_LOG}" >/dev/null 2>&1 || true

  # Use `colab rm` (never stdin heredoc `colab exec`, which can hang on non-TTY pipes) for temp cleanup.
  colab_cmd rm -s "${COLAB_SESSION}" "${remote_report}" >/dev/null 2>&1 || true
  colab_cmd rm -s "${COLAB_SESSION}" "${remote_log}" >/dev/null 2>&1 || true

  if [[ "${dl_report_ok}" -eq 0 ]]; then
    return 75
  fi
  return "${exec_rc}"
}

ATTEMPT_RC=0
run_remote_attempt || ATTEMPT_RC=$?
if [[ "${ATTEMPT_RC}" -eq 75 ]]; then
  echo "[colab-verify] Detected interrupted/unreachable Colab session; recovering automatically with a fresh execution attempt ID..." >&2
  colab_cmd restart-kernel -s "${COLAB_SESSION}" >/dev/null 2>&1 || true
  ATTEMPT_RC=0
  run_remote_attempt || ATTEMPT_RC=$?
fi

if [[ ! -f "${LOCAL_REPORT}" ]]; then
  echo "ERROR: Remote verification did not produce ${LOCAL_REPORT}" >&2
  exit 1
fi

python3 - "${LOCAL_REPORT}" "${LOCAL_SOURCE_SHA256}" "${MODULE_ONLY}" "${INVOCATION_ID}" "${ATTEMPT_ID}" "${ATTEMPT_NUMBER}" "${WORKTREE_TAG}" "${GIT_HEAD_SHA}" "${VERIFIER_SCRIPTS_SHA256}" "${DRIVER_FILE_SHA256}" <<'PY'
import json, pathlib, sys

report = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
(
    expected_sha,
    module_only,
    invocation_id,
    attempt_id,
    attempt_number_str,
    worktree_tag,
    git_head_sha,
    scripts_sha,
    driver_sha,
) = sys.argv[2:11]
expected_module = module_only if module_only else None
expected_attempt_number = int(attempt_number_str)

if report.get("invocation_id") != invocation_id:
    raise SystemExit(
        f"ERROR: Receipt invocation_id mismatch! expected={invocation_id}, got={report.get('invocation_id')}"
    )
if report.get("attempt_id") != attempt_id:
    raise SystemExit(f"ERROR: Receipt attempt_id mismatch! expected={attempt_id}, got={report.get('attempt_id')}")
if report.get("attempt_number") != expected_attempt_number:
    raise SystemExit(
        f"ERROR: Receipt attempt_number mismatch! expected={expected_attempt_number}, got={report.get('attempt_number')}"
    )
if report.get("worktree_tag") != worktree_tag:
    raise SystemExit(f"ERROR: Receipt worktree_tag mismatch! expected={worktree_tag}, got={report.get('worktree_tag')}")
if report.get("module_only") != expected_module:
    raise SystemExit(f"ERROR: Receipt module_only mismatch! expected={expected_module}, got={report.get('module_only')}")
if report.get("git_head_sha") != git_head_sha:
    raise SystemExit(f"ERROR: Receipt git_head_sha mismatch! expected={git_head_sha}, got={report.get('git_head_sha')}")
if report.get("verifier_scripts_sha256") != scripts_sha:
    raise SystemExit("ERROR: Receipt verifier_scripts_sha256 mismatch!")
if report.get("executed_driver_sha256") != driver_sha or report.get("executed_driver_measured_remotely") is not True:
    raise SystemExit(
        f"ERROR: Remote executed driver SHA-256 verification failed! expected={driver_sha}, "
        f"got={report.get('executed_driver_sha256')}, remote={report.get('executed_driver_measured_remotely')}"
    )

pre_sha = report.get("pre_build_source_sha256")
post_sha = report.get("post_build_source_sha256")
if pre_sha != expected_sha or post_sha != expected_sha:
    raise SystemExit(
        f"ERROR: Source SHA-256 mismatch! local={expected_sha}, pre={pre_sha}, post={post_sha}"
    )

if not report.get("dependency_revisions_verified") or not report.get("dependency_worktrees_clean"):
    raise SystemExit(
        "ERROR: Dependency revisions/cleanliness in .lake/packages were not verified against lake-manifest.json!"
    )

audit = report.get("audit") or {}
print(
    f"[colab-verify] Verified invocation={invocation_id[:12]} attempt={attempt_id[:12]} (#{expected_attempt_number}) "
    f"SHA-256={post_sha} (mode={'module:' + module_only if module_only else 'full'})\n"
    f"  overall_status={report.get('overall_status')} "
    f"build_rc={report.get('build_exit_code')} "
    f"audit_rc={report.get('audit_exit_code')} "
    f"deps_verified={report.get('dependency_revisions_verified')} "
    f"deps_clean={report.get('dependency_worktrees_clean')} "
    f"wall={report.get('wall_seconds')}s\n"
    f"  disk_modules={audit.get('disk_modules_count')} "
    f"audited_modules={audit.get('audited_modules_count')} "
    f"theorems_audited={audit.get('total_theorems_audited')} "
    f"constants_audited={audit.get('total_constants_audited')} "
    f"observed_axioms={audit.get('observed_axioms')}"
)

if module_only:
    if (
        report.get("overall_status") != "PASS"
        or report.get("build_exit_code") != 0
        or report.get("audit_exit_code") is not None
        or audit.get("status") != "SKIPPED_MODULE_ONLY"
    ):
        raise SystemExit(1)
else:
    if (
        report.get("overall_status") != "PASS"
        or report.get("build_exit_code") != 0
        or report.get("audit_exit_code") != 0
        or audit.get("status") != "PASS"
        or audit.get("axiom_provenance_granularity") != "exact_per_declaration"
        or not audit.get("zero_sorry_ax")
        or not audit.get("zero_custom_axioms")
        or not audit.get("only_standard_axioms")
        or not audit.get("zero_unsafe_or_partial")
        or not audit.get("zero_transitive_unsafe")
        or not audit.get("all_disk_modules_imported")
    ):
        raise SystemExit(1)
PY

exit "${ATTEMPT_RC}"
