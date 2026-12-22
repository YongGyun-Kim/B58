#!/usr/bin/env python3
"""B58 작업 흐름을 claude -p로 여러 턴 돌리는 시험 스크립트."""
import argparse
import collections
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# 저장소 안에서 돌리면 시험 프로젝트가 이 저장소의 설정을 읽을 수 있어서 저장소 밖에 만든다.
RUNS = Path(os.environ.get("TRIAL_RUNS_DIR") or Path(tempfile.gettempdir()) / "b58-trials").resolve()
TURN_TIMEOUT = int(os.environ.get("TRIAL_TURN_TIMEOUT_MIN", "20")) * 60

ALLOWED_TOOLS = [
    "Read", "Write", "Edit", "Glob", "Grep", "Agent", "Task",
    "Bash(b58:*)", "Bash(bun:*)", "Bash(node:*)", "Bash(npm:*)", "Bash(npx:*)",
    "Bash(git:*)", "Bash(ls:*)", "Bash(mkdir:*)", "Bash(cat:*)",
    "Bash(curl:*)", "Bash(grep:*)", "Bash(find:*)", "Bash(head:*)", "Bash(tail:*)",
    "Bash(wc:*)", "Bash(echo:*)", "Bash(sleep:*)", "Bash(mktemp:*)", "Bash(open:*)",
    "Bash(/Applications/Google Chrome.app/Contents/MacOS/Google Chrome:*)",
    'Bash("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":*)',
]

USER_INSTRUCTION = (
    "너는 이 제품을 주문한 사용자다. 에이전트의 마지막 글에 한국어로 짧게 답한다. "
    "설정에 있는 것만 안다. 설정에 없는 것을 물으면 '알아서 정해'라고 답한다. "
    "에이전트의 마지막 글이 문서를 승인하는지 묻는 글일 때만 승인 여부를 답한다. "
    "그때 에이전트가 보여 준 내용이 설정과 어긋나지 않으면 '승인한다'라고만 답하고, "
    "어긋나면 어긋난 점을 말한다. "
    "에이전트가 질문 없이 진행 상황만 알렸으면 '계속해'라고 답한다. "
    "에이전트가 작업을 끝냈다고 보고하면 '확인했다'라고 답한다. 답만 쓴다."
)


def run(cmd, cwd, env, input_text=None, timeout=TURN_TIMEOUT):
    return subprocess.run(
        cmd, cwd=cwd, env=env, input=input_text, text=True,
        capture_output=True, timeout=timeout,
    )


def call_claude(args, prompt, cwd, env):
    """claude -p를 실행하고 (json 또는 None, 오류 문자열 또는 None, 걸린 초)를 돌려준다."""
    start = time.time()
    try:
        p = run(["claude", "-p", *args], cwd, env, input_text=prompt)
    except subprocess.TimeoutExpired:
        return None, f"timeout {TURN_TIMEOUT // 60}분", time.time() - start
    elapsed = time.time() - start
    try:
        data = json.loads(p.stdout)
    except Exception:
        data = None
    if p.returncode != 0 and data is None:
        return None, f"exit {p.returncode}: {(p.stderr or p.stdout)[:500]}", elapsed
    if data is None:
        return None, f"JSON이 아님: {p.stdout[:300]}", elapsed
    err = f"exit {p.returncode}" if p.returncode != 0 else None
    return data, err, elapsed


def read_status(proj, env):
    p = run(["b58", "status"], proj, env, timeout=60)
    try:
        return json.loads(p.stdout)
    except Exception:
        return None


def read_events(proj):
    events = []
    for f in sorted((proj / ".b58" / "work").glob("*/events.jsonl")):
        for line in f.read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                events.append(json.loads(line))
            except Exception:
                pass
    return events


def event_kind(e):
    for k in ("type", "kind", "event", "name"):
        if isinstance(e.get(k), str):
            return e[k]
    return "?"


def short(text, n=80):
    return " ".join((text or "").split())[:n]


def first_token(v):
    v = v.strip().strip("`*_ ").strip()
    m = re.match(r"[^\s,;`*)(]+", v)
    return m.group(0) if m else v


def doc_metrics(proj):
    docs = {}
    root = proj / "docs" / "work"
    req_text = None
    all_text = ""
    if root.exists():
        for f in sorted(root.glob("*/**/*")):
            if f.is_file():
                text = f.read_text(encoding="utf-8", errors="replace")
                docs[str(f.relative_to(proj))] = len(text.splitlines())
                all_text += "\n" + text
                if req_text is None and ("요구" in f.name or "requirement" in f.name.lower()):
                    req_text = text
        if req_text is None:
            for f in sorted(root.glob("*/**/*.md")):
                t = f.read_text(encoding="utf-8", errors="replace")
                if re.search(r"\bFR-?\d", t):
                    req_text = t
                    break
    m = {"docs_lines": docs}
    if req_text is not None:
        m["FR"] = len(set(re.findall(r"(?<![A-Z])FR-?\d+", req_text)))
        m["NFR"] = len(set(re.findall(r"NFR-?\d+", req_text)))
        sec = re.search(r"^##\s*결정\s*$(.*?)(?=^##\s|\Z)", req_text, re.S | re.M)
        sec_text = sec.group(1) if sec else ""
        m["D"] = len(set(re.findall(r"(?<![A-Za-z])D-?\d+", sec_text)))
        m["근거"] = dict(collections.Counter(
            first_token(v) for v in re.findall(r"근거:\s*([^\n]+)", sec_text)))
    else:
        m["FR"] = m["NFR"] = m["D"] = None
        m["근거"] = {}
    m["판정방법"] = dict(collections.Counter(
        first_token(v) for v in re.findall(r"판정 방법:\s*([^\n]+)", all_text)))
    return m


def code_files(proj):
    skip = {"docs", ".b58", ".claude", ".git", "node_modules"}
    files = {}
    total = 0
    for dirpath, dirs, names in os.walk(proj):
        dirs[:] = [d for d in dirs if d not in skip]
        for n in names:
            f = Path(dirpath) / n
            try:
                lines = len(f.read_text(encoding="utf-8").splitlines())
            except Exception:
                lines = 0
            files[str(f.relative_to(proj))] = lines
            total += lines
    return files, total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", required=True)
    ap.add_argument("--request", required=True)
    ap.add_argument("--persona", required=True)
    ap.add_argument("--model", default="sonnet")
    ap.add_argument("--user-model", default="haiku")
    ap.add_argument("--max-turns", type=int, default=12)
    ap.add_argument("--stop-at", choices=["approval", "end"], default="end")
    ap.add_argument("--bin-dir")
    ap.add_argument("--fixture")
    a = ap.parse_args()

    out = RUNS / a.name
    proj = out / "proj"
    userdir = out / "user"
    if proj.exists():
        sys.exit(f"이미 있다: {proj}")
    proj.mkdir(parents=True)
    userdir.mkdir(parents=True, exist_ok=True)

    env = dict(os.environ)
    if a.bin_dir:
        env["PATH"] = str(Path(a.bin_dir).resolve()) + os.pathsep + env.get("PATH", "")

    request = Path(a.request).read_text(encoding="utf-8").strip()
    persona = Path(a.persona).read_text(encoding="utf-8").strip()

    if a.fixture:
        shutil.copytree(a.fixture, proj, dirs_exist_ok=True, symlinks=True)
        if (proj / "package-lock.json").exists() and not (proj / "node_modules").exists():
            install = run(["npm", "ci", "--no-audit", "--no-fund"], proj, env, timeout=600)
            if install.returncode != 0:
                sys.exit(f"npm ci 실패: {(install.stderr or install.stdout)[-500:]}")
    run(["git", "init", "-q"], proj, env)
    run(["git", "add", "-A"], proj, env)
    run(["git", "-c", "user.name=trial", "-c", "user.email=trial@example.invalid",
         "commit", "-q", "--allow-empty", "-m", "init"], proj, env)
    init = run(["b58", "init"], proj, env, timeout=120)
    ver = run(["b58", "--version"], proj, env, timeout=60).stdout.strip()

    metrics = {
        "name": a.name, "engine_version": ver, "init_exit": init.returncode,
        "stop_reason": None, "turns": 0, "question_turns": 0,
        "cost_usd": {"agent": 0.0, "user": 0.0}, "duration_s": 0.0,
        "errors": [],
    }
    transcript = []  # (turn, role, text)
    tfile = out / "transcript.md"
    turns_f = (out / "turns.jsonl").open("w", encoding="utf-8")
    session = None
    reason = None

    base_args = [
        "--model", a.model, "--output-format", "json",
        "--permission-mode", "acceptEdits",
        "--allowedTools", ",".join(ALLOWED_TOOLS),
    ]

    def write_transcript():
        lines = [f"# {a.name}\n"]
        for n, role, text in transcript:
            lines.append(f"## 턴 {n} {role}\n\n{text}\n")
        tfile.write_text("\n".join(lines), encoding="utf-8")

    def log_turn(n, role, data, elapsed, err):
        rec = {"turn": n, "role": role, "elapsed_s": round(elapsed, 1), "error": err}
        if data:
            for k in ("total_cost_usd", "duration_ms", "num_turns", "usage",
                      "permission_denials", "is_error", "session_id"):
                rec[k] = data.get(k)
        turns_f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        turns_f.flush()
        cost = (data or {}).get("total_cost_usd") or 0
        # 에이전트는 한 세션을 이어서 쓰고, CLI는 그 세션의 누적 비용을 돌려준다. 그래서 더하지 않고 가장 큰 값을 쓴다.
        if role == "agent":
            metrics["cost_usd"]["agent"] = max(metrics["cost_usd"]["agent"], cost)
        else:
            metrics["cost_usd"]["user"] += cost
        metrics["duration_s"] += elapsed

    prompt = f"/b58 {request}"
    n = 0
    while True:
        n += 1
        args = list(base_args)
        if session:
            args += ["--resume", session]
        data, err, el = call_claude(args, prompt, proj, env)
        log_turn(n, "agent", data, el, err)
        if err or data is None or data.get("is_error"):
            msg = err or (data or {}).get("result", "is_error")
            metrics["errors"].append(f"턴 {n} agent: {msg}")
            if data is None or err:
                reason = "agent-turn-failed"
                break
        session = data.get("session_id") or session
        answer = (data.get("result") or "").strip()
        transcript.append((n, "에이전트", answer))
        print(f"[{n}] agent {el:5.0f}s ${data.get('total_cost_usd') or 0:.3f} {short(answer)}", flush=True)
        write_transcript()
        metrics["turns"] = n

        status = read_status(proj, env)
        metrics["last_status"] = status
        events = read_events(proj)
        kinds = [event_kind(e) for e in events]
        asked_approval = "approval-requested" in kinds
        if status is not None and not any(w.get("current") is not None for w in status.get("works", [])) \
                and kinds:
            reason = "work-finished"
            break
        if status is not None and not status.get("works") and not kinds:
            reason = "no-work-created"
            break
        if a.stop_at == "approval" and asked_approval:
            reason = "approval-requested"
            break
        if n >= a.max_turns:
            reason = "max-turns"
            break

        # 사용자 역할 모델
        convo = "\n\n".join(
            f"[{'에이전트' if r == '에이전트' else '사용자'}]\n{t}" for _, r, t in transcript)
        up = (f"## 사용자 설정\n{persona}\n\n## 처음 요청\n{request}\n\n"
              f"## 지금까지의 대화\n{convo}\n\n## 지시\n{USER_INSTRUCTION}")
        udata, uerr, uel = call_claude(
            ["--model", a.user_model, "--output-format", "json", "--tools", "",
             "--system-prompt", "너는 지시에 따라 사용자 역할을 연기하는 모델이다."],
            up, userdir, env)
        log_turn(n, "user", udata, uel, uerr)
        if uerr or udata is None:
            metrics["errors"].append(f"턴 {n} user: {uerr}")
            reason = "user-turn-failed"
            break
        reply = (udata.get("result") or "").strip()
        transcript.append((n, "사용자", reply))
        write_transcript()
        metrics["question_turns"] += 1
        print(f"[{n}] user  {uel:5.0f}s ${udata.get('total_cost_usd') or 0:.3f} {short(reply)}", flush=True)
        prompt = reply

    metrics["stop_reason"] = reason
    turns_f.close()
    write_transcript()

    events = read_events(proj)
    metrics["event_kinds"] = [event_kind(e) for e in events]
    metrics.update(doc_metrics(proj))
    files, total = code_files(proj)
    metrics["code_files"] = files
    metrics["code_lines_total"] = total
    metrics["cost_usd"]["total"] = round(sum(metrics["cost_usd"].values()), 4)
    metrics["duration_s"] = round(metrics["duration_s"], 1)
    (out / "metrics.json").write_text(
        json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"끝: {reason}, 턴 {metrics['turns']}, ${metrics['cost_usd']['total']}, {out}")


if __name__ == "__main__":
    main()
