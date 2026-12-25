"""Explicit cache preparation. Runtime verifies the exact same offline manifest."""

from hashlib import file_digest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REVISIONS = {
    "tiny": "d90ca5fe260221311c53c58e660288d3deb8d356",
    "base": "ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66",
}
HASHES = {
    "tiny": {
        "config.json": "a73a28cdfe1c43ccc7202fa333d1f89c202477271407ae9a7f19afa52039cac8",
        "model.bin": "dcb76c6586fc06cbdac6dd21f14cfd129cc4cdd9dce19bf4ffa62e59cbe6e6d1",
    },
    "base": {
        "config.json": "56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a",
        "model.bin": "d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9",
    },
}
SHARED = {
    "tokenizer.json": "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab",
    "vocabulary.txt": "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913",
}


def valid(path: Path, expected: str) -> bool:
    if path.is_symlink() or not path.is_file():
        return False
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest() == expected


def cache(name: str, directory: Path, *, download: bool = False) -> Path:
    folder = directory / name
    if folder.is_symlink():
        raise ValueError("Invalid model directory")
    for filename, digest in (HASHES[name] | SHARED).items():
        path = folder / filename
        if valid(path, digest):
            continue
        if not download:
            raise ValueError("Missing or corrupt model cache")
        import subprocess
        from tempfile import TemporaryDirectory

        folder.mkdir(exist_ok=True, parents=True)
        with TemporaryDirectory(dir=folder) as tmp:
            target = Path(tmp) / filename
            url = f"https://huggingface.co/Systran/faster-whisper-{name}/resolve/{REVISIONS[name]}/{filename}"
            subprocess.run(
                [
                    "curl",
                    "-q",
                    "-fsSL",
                    "--proto",
                    "=https",
                    "--retry",
                    "2",
                    "--max-time",
                    "600",
                    "--max-filesize",
                    "150000000",
                    "-o",
                    target,
                    url,
                ],
                check=True,
            )
            if not valid(target, digest):
                raise ValueError("Model checksum mismatch")
            target.chmod(0o644)
            target.replace(path)
    return folder


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("name", choices=REVISIONS)
    parser.add_argument("--directory", type=Path, default=ROOT / "models")
    args = parser.parse_args()
    cache(args.name, args.directory, download=True)
    print(f"Verified {args.name} {REVISIONS[args.name]}")
