"""Private, read-only LESICHI application archive. Requires Python 3.11+, pg_dump and age."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess as sp
import sys
import tempfile
from datetime import datetime, timezone, timedelta

PROJECT = {"production": "jmwzomkmxxridgtixdvb", "staging": "krgpgsxpkdghlcccvcal"}


def location(raw, directory=False):
    p = Path(raw)
    if not p.is_absolute() or not (p.is_dir() if directory else p.is_file()):
        raise ValueError("Missing or non-absolute path")
    return p.resolve()


def config(path):
    cfg = json.loads(path.read_text(encoding="utf-8-sig"))
    project = PROJECT[cfg["project"]]
    out = location(cfg["destination"], True)
    source = Path(__file__).resolve().parent
    if out == source or source in out.parents or any((p / ".git").exists() for p in (out, *out.parents)):
        raise ValueError("Backup destination must be outside repository")
    return cfg, project, out


def commands(cfg, project):
    host = cfg["host"]
    if host == f"db.{project}.supabase.co":
        user = "postgres"
    elif re.fullmatch(r"aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com", host):
        user = "postgres." + project
    else:
        raise ValueError("Invalid Supabase database host")
    recipient = cfg["recipient"]
    if not re.fullmatch(r"age1[a-z0-9]{58}", recipient):
        raise ValueError("Expected an age public recipient")
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("PG")}
    env.update(PGSSLMODE="verify-full", PGSSLROOTCERT=str(location(cfg["ca"])),
               PGPASSFILE=str(location(cfg["passfile"])), PGCONNECT_TIMEOUT="15")
    dump = [str(location(cfg["pg_dump"])), "--no-password", "--host", host, "--port", "5432",
            "--username", user, "--dbname", "postgres", "--format=custom", "--strict-names",
            "--schema=public", "--schema=lesichi_internal", "--schema=lesichi_telegram", "--no-publications",
            "--no-subscriptions", "--lock-wait-timeout=30s"]
    return dump, [str(location(cfg["age"])), "-r", recipient], env


def pipeline(first, second, output, env=None):
    """No plaintext files. Do not retain potentially sensitive error output."""
    with sp.Popen(first, env=env, stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.DEVNULL) as producer:
        try:
            with sp.Popen(second, stdin=producer.stdout, stdout=output, stderr=sp.DEVNULL) as consumer:
                producer.stdout.close()
                try:
                    code = consumer.wait(timeout=3600)
                finally:
                    if consumer.poll() is None:
                        consumer.kill()
            if code or producer.wait(timeout=60):
                raise RuntimeError("Archive operation failed")
        finally:
            if producer.poll() is None:
                producer.kill()


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def backup(cfg, project, out):
    dump, encrypt, env = commands(cfg, project)
    name = project + datetime.now(timezone.utc).strftime("-%Y%m%dT%H%M%S%fZ.dump.age")
    archive = out / name
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        staged = Path(tmp) / name
        with staged.open("xb") as file:
            pipeline(dump, encrypt, file, env)
            file.flush()
            os.fsync(file.fileno())
        with staged.open("rb") as file:
            if file.readline(100) != b"age-encryption.org/v1\n" or staged.stat().st_size < 500:
                raise RuntimeError("Missing encrypted archive")
        checksum = staged.with_suffix(".age.sha256")
        checksum.write_text(digest(staged), encoding="ascii")
        if archive.exists() or archive.with_suffix(".age.sha256").exists():
            raise FileExistsError()
        checksum.rename(archive.with_suffix(".age.sha256"))
        staged.rename(archive)
    return archive


def check(project, out, now=None):
    archives = sorted(p for p in out.glob(project + "-*.dump.age")
                      if re.fullmatch(project + r"-\d{8}T\d{12}Z\.dump\.age", p.name))
    if not archives:
        raise RuntimeError("No matching backup")
    path = archives[-1]
    created = datetime.strptime(path.name[len(project)+1:], "%Y%m%dT%H%M%S%fZ.dump.age").replace(tzinfo=timezone.utc)
    age = (now or datetime.now(timezone.utc)) - created
    if not timedelta() <= age <= timedelta(hours=26):
        raise RuntimeError("Missing recent backup")
    if digest(path) != path.with_suffix(".age.sha256").read_text(encoding="ascii").strip():
        raise RuntimeError("Checksum mismatch")
    return path


def verify(cfg, archive, identity):
    # Render every SQL statement to the OS null device. No database connection.
    pipeline([str(location(cfg["age"])), "-d", "-i", str(location(identity)), str(archive)],
             [str(location(cfg["pg_restore"])), "--exit-on-error", "--file", os.devnull], sp.DEVNULL)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["plan", "backup", "check", "verify"])
    parser.add_argument("config", type=Path)
    parser.add_argument("--identity", type=Path)
    args = parser.parse_args()
    cfg, project, out = config(args.config)
    if args.action == "plan":
        commands(cfg, project)
        print("Local configuration checked for", cfg["project"], "(no connections)")
        return
    if args.action == "backup":
        backup(cfg, project, out)
    archive = check(project, out)
    if args.action == "verify":
        if not args.identity:
            parser.error("verify requires --identity")
        verify(cfg, archive, args.identity)
    print(args.action, "OK", archive.name)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("FAILED", type(error).__name__, str(error) if type(error) is RuntimeError else
              "Check configuration, paths, TLS, local permissions and utilities.", file=sys.stderr)
        sys.exit(1)
