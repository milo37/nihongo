#!/usr/bin/env python3
"""Passage audio STAGING -> PROD copy for .github/workflows/prod-content.yml.

  passage-audio-copy.py missing BUCKET OUT     keys of the audio list that BUCKET
                                               lacks (.mp3 or .marks.json) -> OUT
  passage-audio-copy.py fetch BUCKET KEYS DIR  download both files of each key,
                                               write DIR/manifest.txt (sha256)
  passage-audio-copy.py put BUCKET DIR         check the manifest, then upload
                                               each file only if the key is new

Never deletes and never overwrites: put uses If-None-Match: *, so a key that
appeared in between fails the job instead of being replaced.
"""
import hashlib
import json
import os
import subprocess
import sys

LIST = "content/audio/reading-passages.audio.v1.json"
PREFIX = "audio/passages/"
TYPES = {".mp3": "audio/mpeg", ".marks.json": "application/json"}
CACHE = "public, max-age=31536000, immutable"


def fail(message):
    print(f"::error::{message}")
    sys.exit(1)


def aws(*args):
    return subprocess.run(["aws", *args], check=True, capture_output=True, text=True).stdout


def listed_keys():
    with open(LIST) as handle:
        return sorted({p["key"] for p in json.load(handle)["passages"]})


def missing(bucket, out):
    names = set()
    raw = aws("s3api", "list-objects-v2", "--bucket", bucket, "--prefix", PREFIX,
              "--query", "Contents[].Key", "--output", "json")
    names.update(json.loads(raw) or [])
    keys = listed_keys()
    lack = [k for k in keys if any(f"{PREFIX}{k}{ext}" not in names for ext in TYPES)]
    with open(out, "w") as handle:
        handle.write("".join(f"{k}\n" for k in lack))
    print(json.dumps({"keys": len(keys), "missingKeys": len(lack), "objects": 2 * len(lack)}))


def sha256(path):
    with open(path, "rb") as handle:
        return hashlib.sha256(handle.read()).hexdigest()


def fetch(bucket, keys_file, directory):
    keys = open(keys_file).read().split()
    os.makedirs(directory, exist_ok=True)
    lines = []
    for key in keys:
        for ext in TYPES:
            name = f"{key}{ext}"
            path = os.path.join(directory, name)
            try:
                aws("s3api", "get-object", "--bucket", bucket, "--key", f"{PREFIX}{name}", path)
            except subprocess.CalledProcessError:
                fail(f"STAGING has no {name}")
            lines.append(f"{sha256(path)}  {name}\n")
    with open(os.path.join(directory, "manifest.txt"), "w") as handle:
        handle.writelines(lines)
    print(json.dumps({"keys": len(keys), "objects": len(lines)}))


def put(bucket, directory):
    entries = [line.split() for line in open(os.path.join(directory, "manifest.txt"))]
    for digest, name in entries:
        if sha256(os.path.join(directory, name)) != digest:
            fail(f"{name} changed since the dry run")
    copied = 0
    for _, name in entries:
        ext = ".marks.json" if name.endswith(".marks.json") else ".mp3"
        try:
            aws("s3api", "put-object", "--bucket", bucket, "--key", f"{PREFIX}{name}",
                "--body", os.path.join(directory, name), "--content-type", TYPES[ext],
                "--cache-control", CACHE, "--if-none-match", "*")
        except subprocess.CalledProcessError as error:
            fail(f"{name} not written ({copied} written before it): {error.stderr.strip()[:200]}")
        copied += 1
    print(json.dumps({"copied": copied, "failed": 0}))


if __name__ == "__main__":
    command, *rest = sys.argv[1:]
    {"missing": missing, "fetch": fetch, "put": put}[command](*rest)
