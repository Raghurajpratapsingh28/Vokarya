"""Protocol v1. Never hand paths, containers or unverified bytes to a decoder."""

import errno
import os
import stat
import struct
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path

import av
import numpy as np
from jobs import Job, PermanentFailure

RATE = 16000


@dataclass(frozen=True)
class Source:
    storage_key: str
    size_bytes: int
    checksum: str
    duration_ms: int
    codec: str
    version: int

    def header(self) -> bytes:
        if self.duration_ms < 1000:
            raise PermanentFailure("too_short")
        if self.duration_ms > 300000 or self.codec not in {"pcm_s16le", "mulaw"}:
            raise PermanentFailure("unsupported_audio")
        pcm = self.codec == "pcm_s16le"
        width = 2 if pcm else 1
        samples = self.duration_ms * 16
        if self.size_bytes != (44 if pcm else 58) + samples * width:
            raise PermanentFailure("corrupt_audio")
        fmt = struct.pack(
            "<4sI8sIHHIIHH",
            b"RIFF",
            self.size_bytes - 8,
            b"WAVEfmt ",
            16 if pcm else 18,
            1 if pcm else 7,
            1,
            RATE,
            RATE * width,
            width,
            8 * width,
        )
        if not pcm:
            fmt += struct.pack("<H4sII", 0, b"fact", 4, samples)
        return fmt + struct.pack("<4sI", b"data", samples * width)


def read_clip(root: Path, job: Job, source: Source) -> np.ndarray:
    header = source.header()
    owner, name = str(job.user_id), f"{job.target_id}.wav"
    if source.storage_key != f"{owner}/{name}":
        raise PermanentFailure("invalid_storage_key")
    flags = os.O_RDONLY | os.O_NOFOLLOW
    try:
        directory = os.open(root, flags | os.O_DIRECTORY)
        try:
            tenant = os.open(owner, flags | os.O_DIRECTORY, dir_fd=directory)
            try:
                fd = os.open(name, flags | os.O_NONBLOCK, dir_fd=tenant)
            finally:
                os.close(tenant)
        finally:
            os.close(directory)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(fd)
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_nlink != 1
                or info.st_size != source.size_bytes
            ):
                raise PermanentFailure("corrupt_audio")
            data = stream.read(source.size_bytes + 1)
    except OSError as exc:
        if exc.errno in (errno.ELOOP, errno.ENOTDIR):
            raise PermanentFailure("invalid_storage_key") from None
        raise
    if len(data) != source.size_bytes or sha256(data).hexdigest() != source.checksum:
        raise PermanentFailure("corrupt_audio")
    if not data.startswith(header):
        raise PermanentFailure("unsupported_audio")
    payload = memoryview(data)[len(header) :]
    if source.codec == "pcm_s16le":
        raw = np.frombuffer(payload, dtype="<i2")
    else:
        # Fixed FFmpeg G.711 codec. At most one second per packet, one output sample per byte.
        codec = av.CodecContext.create("pcm_mulaw", "r")
        codec.sample_rate, codec.layout, codec.thread_count = RATE, "mono", 1
        raw = np.empty(len(payload), dtype=np.int16)
        for offset in range(0, len(payload), RATE):
            packet = payload[offset : offset + RATE]
            frames = codec.decode(av.Packet(packet))
            if (
                len(frames) != 1
                or frames[0].samples != len(packet)
                or frames[0].format.name != "s16"
            ):
                raise PermanentFailure("corrupt_audio")
            raw[offset : offset + len(packet)] = frames[0].to_ndarray()[0]
    return raw.astype(np.float32) / np.float32(32768)
