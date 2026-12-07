#!/usr/bin/env python3
"""PROD content task helper for .github/workflows/prod-content.yml.

  content-op.py send DOCUMENT TASK OUT   run the SSM document on $INSTANCE_ID,
                                         keep the command's JSON result in OUT
  content-op.py check OUT EXPECTED       numbers of OUT match EXPECTED
                                         ("IMPORT=364 skippedPublished=1948")
  content-op.py same OUT OTHER           same numbers and same files as OTHER
  content-op.py done OUT                 nothing left to do (after apply)

Every check also fails on deleted, conflicts, issues or failures above 0:
these tasks never delete. Prints only numbers and file digests.
"""
import json
import os
import subprocess
import sys
import time

# Keys an EXPECTED value must name, per kind of result.
REQUIRED = {
    "furigana": ["created", "updated", "deleted"],
    "question_set": ["IMPORT"],
    "explanation_ja": ["CREATE"],
}
# Keys that say there is work left; 0 everywhere after a successful apply.
WORK = {
    "furigana": ["created", "updated"],
    "question_set": ["IMPORT", "REVIEW_REQUEST", "APPROVAL", "PUBLICATION"],
    "explanation_ja": ["CREATE", "REVIEW_REQUEST", "APPROVAL", "PUBLICATION"],
}
NEVER = ["deleted", "conflicts", "issues", "failures"]


def fail(message):
    print(f"::error::{message}")
    sys.exit(1)


def aws(*args):
    return subprocess.run(
        ["aws", *args], check=True, capture_output=True, text=True
    ).stdout.strip()


def send(document, task, out):
    instance = os.environ["INSTANCE_ID"]
    command = aws(
        "ssm", "send-command", "--instance-ids", instance,
        "--document-name", document, "--parameters", json.dumps({"task": [task]}),
        "--comment", f"prod-content {task}", "--query", "Command.CommandId",
        "--output", "text",
    )
    print(f"command {command}")
    deadline = time.time() + 1860
    while True:
        time.sleep(10)
        try:
            status = aws(
                "ssm", "get-command-invocation", "--command-id", command,
                "--instance-id", instance, "--query", "Status", "--output", "text",
            )
        except subprocess.CalledProcessError:
            status = "Pending"
        if status not in ("Pending", "InProgress", "Delayed"):
            break
        if time.time() > deadline:
            fail(f"still {status} after 31 minutes")
    stdout = aws(
        "ssm", "get-command-invocation", "--command-id", command,
        "--instance-id", instance, "--query", "StandardOutputContent",
        "--output", "text",
    )
    results = [line for line in stdout.splitlines() if line.startswith('{"event":')]
    print(f"status {status}")
    if status != "Success" or not results:
        fail(f"{task}: status {status}, {len(results)} result line(s)")
    with open(out, "w") as handle:
        handle.write(results[-1] + "\n")
    print(json.dumps(numbers(results[-1])))


def numbers(line):
    raw = json.loads(line)
    event = raw["event"]
    kind = next(k for k in REQUIRED if event.startswith(k))
    flat = {"kind": kind, "event": event}
    for key, value in raw.items():
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)):
            flat[key] = value
        elif isinstance(value, list) and key in NEVER:
            flat[key] = len(value)
    for key, value in (raw.get("pending") or {}).items():
        flat[key] = value
    files = raw.get("files")
    digest = [raw.get("fileSha256"), raw.get("retiredSha256")]
    if files:
        digest = [f"{f['name']}:{f['sha256']}" for f in files]
    flat["files"] = digest
    return flat


def load(path):
    with open(path) as handle:
        return numbers(handle.read().strip())


def guard(flat):
    for key in NEVER:
        if flat.get(key, 0) != 0:
            fail(f"{key} = {flat[key]}; this task never deletes or overrides")


def check(path, expected):
    flat = load(path)
    guard(flat)
    pairs = dict(part.split("=", 1) for part in expected.split())
    missing = [key for key in REQUIRED[flat["kind"]] if key not in pairs]
    if missing:
        fail(f"expected must name {', '.join(missing)}")
    wrong = [
        f"{key} expected {value}, dry run {flat.get(key)}"
        for key, value in pairs.items()
        if str(flat.get(key)) != value
    ]
    if wrong:
        fail("; ".join(wrong))
    print(f"matches: {expected}")


def same(path, other):
    a, b = load(path), load(other)
    guard(a)
    keys = sorted(set(a) | set(b))
    wrong = [f"{k}: {b.get(k)} -> {a.get(k)}" for k in keys if a.get(k) != b.get(k)]
    if wrong:
        fail("dry run changed since the approved one: " + "; ".join(wrong))
    print("same as the approved dry run")


def done(path):
    flat = load(path)
    guard(flat)
    left = {k: flat.get(k) for k in WORK[flat["kind"]] if flat.get(k, 0) != 0}
    if left:
        fail(f"work left after apply: {left}")
    print("nothing left to do")


if __name__ == "__main__":
    command, *rest = sys.argv[1:]
    {"send": send, "check": check, "same": same, "done": done}[command](*rest)
