"""Copy a SQLite database with integrity checks and an exclusive destination."""

import argparse
from contextlib import closing
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory


def backup(source: Path, destination: Path):
    source = source.resolve(strict=True)
    if not source.is_file():
        raise ValueError("The source must be an existing SQLite file.")
    if destination.exists() or destination.is_symlink():
        raise FileExistsError("The destination already exists.")
    with TemporaryDirectory(prefix=".bizguard-backup-", dir=destination.parent) as directory:
        temporary = Path(directory) / "backup.db"
        descriptor = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(descriptor)
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original:
            with closing(sqlite3.connect(temporary)) as copy:
                original.backup(copy)
                if copy.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise ValueError("SQLite integrity check failed.")
                if copy.execute("PRAGMA foreign_key_check").fetchone() is not None:
                    raise ValueError("SQLite foreign-key check failed.")
        os.link(temporary, destination)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("destination", type=Path)
    args = cli.parse_args()
    try:
        backup(args.source, args.destination)
    except (OSError, sqlite3.Error, ValueError):
        cli.exit(1, "Backup failed. Check the source, destination, permissions and database integrity.\n")
    print("SQLite copy passed integrity and foreign-key checks.")
