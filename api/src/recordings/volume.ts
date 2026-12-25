import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, statfs, unlink, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { recordings } from '@prisma/client';
import { failure } from '../errors.ts';

type Clip = Pick<
  recordings,
  'user_id' | 'id' | 'storage_key' | 'size_bytes' | 'checksum' | 'duration_ms' | 'codec'
>;
export interface ClipStorage {
  capacity(): Promise<{ availableBytes: number; usedBytes: number }>;
  admit(bytes: number): Promise<void>;
  write(clip: Clip, offset: number, data: Buffer, replay: boolean): Promise<void>;
  finalize(clip: Clip): Promise<void>;
  verify(clip: Clip): Promise<void>;
  partialSize(clip: Clip): Promise<number>;
  finalized(clip: Clip): Promise<boolean>;
  remove(clip: Clip): Promise<void>;
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
const unavailable = () => failure(503, 'storage_unavailable');

// Only fixed-layout little-endian mono WAVE. Every possible sample code is valid.
// Reject extra chunks, nested containers, padding and trailing data.
function validWave(b: Buffer, clip: Clip) {
  const pcm = clip.codec === 'pcm_s16le';
  const data = pcm ? 36 : 50;
  const samples = clip.duration_ms * 16;
  const width = pcm ? 2 : 1;
  const tag = (pos: number, name: string) =>
    b.subarray(pos, pos + name.length).equals(Buffer.from(name));
  return (
    (pcm || clip.codec === 'mulaw') &&
    b.length >= data + 8 &&
    tag(0, 'RIFF') &&
    b.readUInt32LE(4) === Number(clip.size_bytes) - 8 &&
    tag(8, 'WAVEfmt ') &&
    b.readUInt32LE(16) === (pcm ? 16 : 18) &&
    b.readUInt16LE(20) === (pcm ? 1 : 7) &&
    b.readUInt16LE(22) === 1 &&
    b.readUInt32LE(24) === 16000 &&
    b.readUInt32LE(28) === 16000 * width &&
    b.readUInt16LE(32) === width &&
    b.readUInt16LE(34) === width * 8 &&
    (pcm ||
      (b.readUInt16LE(36) === 0 &&
        tag(38, 'fact') &&
        b.readUInt32LE(42) === 4 &&
        b.readUInt32LE(46) === samples)) &&
    tag(data, 'data') &&
    b.readUInt32LE(data + 4) === samples * width &&
    Number(clip.size_bytes) === samples * width + data + 8
  );
}

async function syncDirectory(dir: string) {
  const handle = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function inspect(handle: FileHandle, clip: Clip) {
  const stat = await handle.stat();
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== Number(clip.size_bytes))
    throw failure(422, 'length_mismatch');
  const digest = createHash('sha256');
  const buffer = Buffer.alloc(65536);
  let pos = 0;
  while (pos < stat.size) {
    const length = Math.min(stat.size - pos, buffer.length);
    const { bytesRead } = await handle.read(buffer, 0, length, pos);
    if (bytesRead !== length) throw unavailable();
    if (pos === 0 && !validWave(buffer.subarray(0, length), clip))
      throw failure(415, 'unsupported_audio');
    digest.update(buffer.subarray(0, length));
    pos += length;
  }
  if (digest.digest('hex') !== clip.checksum) throw failure(422, 'hash_mismatch');
}

async function exists(path: string) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink !== 1) throw unavailable();
    return true;
  } catch (e) {
    if (missing(e)) return false;
    throw e;
  }
}

export function privateVolume(directory: string, reserveBytes = 512 * 1024 * 1024): ClipStorage {
  const root = resolve(directory);
  async function capacity() {
    const fs = await statfs(root);
    return { availableBytes: fs.bavail * fs.bsize, usedBytes: (fs.blocks - fs.bfree) * fs.bsize };
  }
  async function admit(bytes: number) {
    const free = (await capacity()).availableBytes;
    if (free < reserveBytes + bytes) throw failure(503, 'disk_pressure');
  }
  async function paths(clip: Clip, create = false) {
    if (
      !uuid.test(clip.user_id) ||
      !uuid.test(clip.id) ||
      clip.storage_key !== `${clip.user_id}/${clip.id}.wav`
    )
      throw unavailable();
    const dir = join(root, clip.user_id);
    if (create) {
      await mkdir(dir, { recursive: true, mode: 0o750 });
      await syncDirectory(root);
    }
    try {
      if (!(await lstat(dir)).isDirectory()) throw unavailable();
    } catch (e) {
      if (!missing(e)) throw e;
    }
    const file = join(root, clip.storage_key);
    return { dir, file, part: `${file}.part` };
  }
  async function check(path: string, clip: Clip) {
    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      await inspect(handle, clip);
    } finally {
      await handle.close();
    }
  }
  return {
    capacity,
    admit,
    async write(clip, offset, data, replay) {
      const { dir, part, file } = await paths(clip, true);
      if (await exists(file)) throw failure(409, 'finalize_required');
      await admit(data.length);
      const handle = await open(
        part,
        constants.O_RDWR |
          constants.O_NOFOLLOW |
          constants.O_NONBLOCK |
          (offset === 0 && !replay ? constants.O_CREAT : 0),
        0o640,
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size < offset) throw unavailable();
        if (replay) {
          const previous = Buffer.alloc(data.length);
          const { bytesRead } = await handle.read(previous, 0, data.length, offset);
          if (bytesRead !== data.length || !previous.equals(data))
            throw failure(409, 'chunk_conflict');
          return;
        }
        // A failed commit can leave an unacknowledged tail on disk.
        await handle.truncate(offset);
        let written = 0;
        while (written < data.length) {
          const { bytesWritten } = await handle.write(
            data,
            written,
            data.length - written,
            offset + written,
          );
          if (!bytesWritten) throw unavailable();
          written += bytesWritten;
        }
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (!offset) await syncDirectory(dir);
    },
    async partialSize(clip) {
      const { part } = await paths(clip);
      if (!(await exists(part))) return 0;
      return (await lstat(part)).size;
    },
    async finalized(clip) {
      return exists((await paths(clip)).file);
    },
    async finalize(clip) {
      const { part, file, dir } = await paths(clip);
      if (!(await exists(file))) {
        await check(part, clip);
        await rename(part, file);
      }
      await syncDirectory(dir);
      await check(file, clip);
    },
    async verify(clip) {
      try {
        await check((await paths(clip)).file, clip);
      } catch {
        throw failure(503, 'recording_integrity');
      }
    },
    async remove(clip) {
      const { dir, part, file } = await paths(clip);
      for (const path of [part, file]) {
        try {
          await unlink(path);
        } catch (e) {
          if (!missing(e)) throw e;
        }
      }
      try {
        await syncDirectory(dir);
      } catch (e) {
        if (!missing(e)) throw e;
      }
    },
  };
}
