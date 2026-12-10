#!/usr/bin/env bash
# Remote verification orchestrator for AlayaFormal (Lean 4 + Mathlib4) on Google Colab High-RAM CPU.
# Strictly forbids local Lean/Elan/Lake execution; all compilation and transitive axiom audits run remotely.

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
              and `lake exe audit-axioms`, verify source SHA-256 parity, and download logs.
  status      Show active Colab session status and compute-unit usage.
  stop        Stop and release the dedicated Colab session ($COLAB_SESSION only).

Options:
  -s, --session NAME      Colab session name (default: alaya-lean4-formal)
  --config PATH           Isolated Colab session state file (default: /tmp/alaya-formal-colab-sessions.json)
  --artifact-dir PATH     Local output directory for downloaded logs and audit JSON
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
  "${COLAB_BIN}" --config "${COLAB_CONFIG}" "$@"
}

stop_dedicated_session() {
  if colab_cmd status -s "${COLAB_SESSION}" >/dev/null 2>&1; then
    echo "[colab-verify] Releasing Colab session '${COLAB_SESSION}'..."
    colab_cmd stop -s "${COLAB_SESSION}" || true
  else
    echo "[colab-verify] Session '${COLAB_SESSION}' is already stopped."
  fi
}

if [[ "${SUBCOMMAND}" == "stop" ]]; then
  stop_dedicated_session
  exit 0
fi

if [[ "${SUBCOMMAND}" == "status" ]]; then
  colab_cmd sessions || true
  colab_cmd status -s "${COLAB_SESSION}" || true
  colab_cmd usage || true
  exit 0
fi

if [[ "${SUBCOMMAND}" != "verify" ]]; then
  echo "ERROR: Unknown subcommand '${SUBCOMMAND}' (expected verify, status, or stop)." >&2
  exit 2
fi

TMP_TAR="/tmp/alaya-formal-sync-$$.tar.gz"
cleanup() {
  rm -f "${TMP_TAR}"
  if [[ "${EPHEMERAL}" -eq 1 ]]; then
    stop_dedicated_session
  fi
}
trap cleanup EXIT

ensure_high_ram_cpu_session() {
  local status_out=""
  if status_out="$(colab_cmd status -s "${COLAB_SESSION}" 2>&1)"; then
    if [[ "${status_out}" == *"Hardware: CPU"* && "${status_out}" == *"Shape: High-RAM"* ]]; then
      echo "[colab-verify] Reusing active High-RAM CPU session: ${status_out}"
      return 0
    fi
    echo "[colab-verify] Existing session shape mismatch (${status_out}); recreating as High-RAM CPU..."
    colab_cmd stop -s "${COLAB_SESSION}" >/dev/null 2>&1 || true
  fi
  echo "[colab-verify] Provisioning Google Colab High-RAM CPU session '${COLAB_SESSION}'..."
  colab_cmd new -s "${COLAB_SESSION}" --high-mem
  status_out="$(colab_cmd status -s "${COLAB_SESSION}")"
  echo "[colab-verify] Active session: ${status_out}"
  if [[ "${status_out}" != *"Hardware: CPU"* || "${status_out}" != *"Shape: High-RAM"* ]]; then
    echo "ERROR: Provisioned session is not High-RAM CPU: ${status_out}" >&2
    exit 1
  fi
}

LOCAL_SOURCE_SHA256="$(python3 - "${FORMAL_ROOT}" "${TMP_TAR}" <<'PY'
import hashlib, pathlib, sys, tarfile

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
        digest = hashlib.sha256(full.read_bytes()).hexdigest()
        acc.update(f"{rel}\0{digest}\n".encode("utf-8"))
        tf.add(full, arcname=rel)

print(acc.hexdigest())
PY
)"

GIT_HEAD_SHA="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || echo "unknown")"
if [[ -n "$(git -C "${REPO_ROOT}" status --porcelain -- docs/formal-proofs 2>/dev/null || true)" ]]; then
  GIT_HEAD_SHA="${GIT_HEAD_SHA}-dirty"
fi

echo "[colab-verify] Local source manifest SHA-256: ${LOCAL_SOURCE_SHA256} (git: ${GIT_HEAD_SHA})"

mkdir -p "${ARTIFACT_DIR}"
LOCAL_REPORT="${ARTIFACT_DIR}/latest-verify-report.json"
LOCAL_LOG="${ARTIFACT_DIR}/latest-build.log"
rm -f "${LOCAL_REPORT}" "${LOCAL_LOG}"

run_remote_attempt() {
  ensure_high_ram_cpu_session
  echo "[colab-verify] Uploading source bundle to '${COLAB_SESSION}'..."
  colab_cmd upload -s "${COLAB_SESSION}" "${TMP_TAR}" /tmp/alaya-formal-sync.tar.gz

  local exec_rc=0
  colab_cmd exec --timeout 0 -s "${COLAB_SESSION}" \
    --env "EXPECTED_SOURCE_SHA256=${LOCAL_SOURCE_SHA256}" \
    --env "GIT_HEAD_SHA=${GIT_HEAD_SHA}" \
    --env "FORCE_CLEAN=${FORCE_CLEAN}" \
    -f "${SCRIPT_DIR}/remote_verify_driver.py" || exec_rc=$?

  local dl_report_ok=0
  if colab_cmd download -s "${COLAB_SESSION}" /content/alaya-formal-verify-report.json "${LOCAL_REPORT}" >/dev/null 2>&1; then
    dl_report_ok=1
  fi
  colab_cmd download -s "${COLAB_SESSION}" /content/alaya-formal-build.log "${LOCAL_LOG}" >/dev/null 2>&1 || true

  if [[ "${dl_report_ok}" -eq 0 ]]; then
    # Remote VM disconnected or was preempted before producing a verification report.
    return 75
  fi
  return "${exec_rc}"
}

ATTEMPT_RC=0
run_remote_attempt || ATTEMPT_RC=$?

if [[ "${ATTEMPT_RC}" -eq 75 ]]; then
  echo "[colab-verify] Detected interrupted/unreachable Colab session; recovering automatically..." >&2
  colab_cmd stop -s "${COLAB_SESSION}" >/dev/null 2>&1 || true
  ATTEMPT_RC=0
  run_remote_attempt || ATTEMPT_RC=$?
fi

if [[ ! -f "${LOCAL_REPORT}" ]]; then
  echo "ERROR: Remote verification did not produce ${LOCAL_REPORT}" >&2
  exit 1
fi

python3 - "${LOCAL_REPORT}" "${LOCAL_SOURCE_SHA256}" <<'PY'
import json, pathlib, sys

report = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
expected_sha = sys.argv[2]

pre_sha = report.get("pre_build_source_sha256")
post_sha = report.get("post_build_source_sha256")
if pre_sha != expected_sha or post_sha != expected_sha:
    raise SystemExit(
        f"ERROR: Source SHA-256 mismatch! local={expected_sha}, pre={pre_sha}, post={post_sha}"
    )

audit = report.get("audit") or {}
print(
    f"[colab-verify] Verified SHA-256={post_sha}\n"
    f"  overall_status={report.get('overall_status')} "
    f"build_rc={report.get('build_exit_code')} "
    f"audit_rc={report.get('audit_exit_code')} "
    f"cache_reused={report.get('mathlib_cache_reused')} "
    f"wall={report.get('wall_seconds')}s\n"
    f"  theorems_audited={audit.get('total_theorems_audited')} "
    f"constants_audited={audit.get('total_constants_audited')} "
    f"observed_axioms={audit.get('observed_axioms')}"
)

if (
    report.get("overall_status") != "PASS"
    or report.get("build_exit_code") != 0
    or report.get("audit_exit_code") != 0
    or audit.get("status") != "PASS"
    or not audit.get("zero_sorry_ax")
    or not audit.get("zero_custom_axioms")
    or not audit.get("only_standard_axioms")
):
    raise SystemExit(1)
PY

exit "${ATTEMPT_RC}"
