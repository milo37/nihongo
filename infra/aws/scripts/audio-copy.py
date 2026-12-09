#!/usr/bin/env python3
"""STAGING -> PROD audio copy for .github/workflows/prod-content.yml.

KIND is passage (reading passage read-aloud, public through CloudFront) or
listening (listening questions, private, served by the API to members).

  audio-copy.py KIND missing BUCKET OUT      files of the KIND audio list BUCKET
                                             lacks -> OUT
  audio-copy.py KIND fetch BUCKET FILES DIR  download those files,
                                             write DIR/manifest.txt (sha256)
  audio-copy.py KIND put BUCKET DIR          check the manifest, then upload
                                             each file only if the key is new

Never deletes and never overwrites: put uses If-None-Match: *, so a key that
appeared in between fails the job instead of being replaced.
"""
import hashlib
import json
import os
import subprocess
import sys

KINDS = {
    # #1183: one mp3 and its word timings per passage key.
    "passage": {
        "list": "content/audio/reading-passages.audio.v1.json",
        "entries": "passages",
        "prefix": "audio/passages/",
        "types": {".mp3": "audio/mpeg", ".marks.json": "application/json"},
        "cache": "public, max-age=31536000, immutable",
    },
    # #1368: one mp3 per listening question, same headers as the
    # Listening audio workflow uploads to STAGING.
    "listening": {
        "list": "content/audio/listening.audio.v1.json",
        "entries": "items",
        "prefix": "audio/listening/",
        "types": {".mp3": "audio/mpeg"},
        "cache": "private, max-age=31536000, immutable",
    },
}


def fail(message):
    print(f"::error::{message}")
    sys.exit(1)


def aws(*args):
    return subprocess.run(["aws", *args], check=True, capture_output=True, text=True).stdout


def listed_keys(kind):
    with open(kind["list"]) as handle:
        return sorted({entry["key"] for entry in json.load(handle)[kind["entries"]]})


def missing(kind, bucket, out):
    prefix = kind["prefix"]
    raw = aws("s3api", "list-objects-v2", "--bucket", bucket, "--prefix", prefix,
              "--query", "Contents[].Key", "--output", "json")
    names = set(json.loads(raw) or [])
    keys = listed_keys(kind)
    # Only the files that are missing: a key with one of its files gets the
    # others, and nothing that exists is ever written again.
    lack = [f"{k}{ext}" for k in keys for ext in kind["types"] if f"{prefix}{k}{ext}" not in names]
    with open(out, "w") as handle:
        handle.write("".join(f"{name}\n" for name in lack))
    lacking_keys = {name.split(".", 1)[0] for name in lack}
    print(json.dumps({"keys": len(keys), "missingKeys": len(lacking_keys), "objects": len(lack)}))


def sha256(path):
    with open(path, "rb") as handle:
        return hashlib.sha256(handle.read()).hexdigest()


def fetch(kind, bucket, files_list, directory):
    names = open(files_list).read().split()
    os.makedirs(directory, exist_ok=True)
    lines = []
    for name in names:
        path = os.path.join(directory, name)
        try:
            aws("s3api", "get-object", "--bucket", bucket, "--key", f"{kind['prefix']}{name}", path)
        except subprocess.CalledProcessError:
            fail(f"STAGING has no {name}")
        lines.append(f"{sha256(path)}  {name}\n")
    with open(os.path.join(directory, "manifest.txt"), "w") as handle:
        handle.writelines(lines)
    print(json.dumps({"objects": len(lines)}))


def put(kind, bucket, directory):
    entries = [line.split() for line in open(os.path.join(directory, "manifest.txt"))]
    for digest, name in entries:
        if sha256(os.path.join(directory, name)) != digest:
            fail(f"{name} changed since the dry run")
    copied = 0
    for _, name in entries:
        ext = ".marks.json" if name.endswith(".marks.json") else ".mp3"
        try:
            aws("s3api", "put-object", "--bucket", bucket, "--key", f"{kind['prefix']}{name}",
                "--body", os.path.join(directory, name), "--content-type", kind["types"][ext],
                "--cache-control", kind["cache"], "--if-none-match", "*")
        except subprocess.CalledProcessError as error:
            fail(f"{name} not written ({copied} written before it): {error.stderr.strip()[:200]}")
        copied += 1
    print(json.dumps({"copied": copied, "failed": 0}))


if __name__ == "__main__":
    kind_name, command, *rest = sys.argv[1:]
    if kind_name not in KINDS:
        fail(f"KIND must be one of {', '.join(KINDS)}")
    {"missing": missing, "fetch": fetch, "put": put}[command](KINDS[kind_name], *rest)
