import { createReadStream, createWriteStream, type WriteStream } from "node:fs";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { createDeflateRaw, crc32 } from "node:zlib";

/**
 * A streaming ZIP writer for backups: entries are deflated as they are read, so a large
 * database dump never sits in memory. It writes the classic (non-ZIP64) format, which every
 * unzip tool reads; one archive holds up to 65,535 files and 4 GiB per file and in total, and
 * writing past that fails loudly rather than producing a broken archive.
 */
const LIMIT = 0xffff_ffff;

interface Entry {
  name: Buffer;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
  dosTime: number;
  dosDate: number;
}

function dosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    dosTime: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    dosDate: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

export class ZipWriter {
  private readonly entries: Entry[] = [];
  private offset = 0;
  private failure: Error | null = null;

  private constructor(private readonly out: WriteStream) {
    out.on("error", (err) => {
      this.failure ??= err;
    });
  }

  /** Starts an archive at `path` (the file is created now and complete after `finish`). */
  static create(path: string): ZipWriter {
    return new ZipWriter(createWriteStream(path, { flags: "wx" }));
  }

  private async write(chunk: Buffer): Promise<void> {
    if (this.failure) throw this.failure;
    this.offset += chunk.length;
    if (this.offset > LIMIT) throw new Error("The archive is larger than 4 GiB, which the zip format used here can't hold");
    if (!this.out.write(chunk)) await once(this.out, "drain");
  }

  /** Adds one entry named `name` (a relative path with forward slashes) from a byte stream. */
  async addStream(name: string, source: AsyncIterable<Buffer>, modified: Date = new Date()): Promise<void> {
    if (this.entries.length >= 0xffff) throw new Error("The archive holds more than 65,535 files, which the zip format used here can't hold");
    const nameBytes = Buffer.from(name, "utf8");
    const { dosTime, dosDate } = dosDateTime(modified);
    const entry: Entry = { name: nameBytes, crc: 0, compressed: 0, size: 0, offset: this.offset, dosTime, dosDate };

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0808, 6); // sizes follow the data; names are UTF-8
    header.writeUInt16LE(8, 8); // deflate
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt16LE(nameBytes.length, 26);
    await this.write(header);
    await this.write(nameBytes);

    async function* counted() {
      for await (const piece of source) {
        const chunk = Buffer.isBuffer(piece) ? piece : Buffer.from(piece);
        entry.crc = crc32(chunk, entry.crc);
        entry.size += chunk.length;
        yield chunk;
      }
    }
    await pipeline(Readable.from(counted()), createDeflateRaw({ level: 6 }), async (deflated: AsyncIterable<Buffer>) => {
      for await (const chunk of deflated) {
        entry.compressed += chunk.length;
        await this.write(chunk);
      }
    });

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(entry.crc, 4);
    descriptor.writeUInt32LE(entry.compressed, 8);
    descriptor.writeUInt32LE(entry.size, 12);
    await this.write(descriptor);
    this.entries.push(entry);
  }

  /** Adds the file at `path` under `name`, keeping its modification time. */
  async addFile(name: string, path: string, modified: Date): Promise<void> {
    await this.addStream(name, createReadStream(path), modified);
  }

  /** Writes the directory and closes the file; resolves once everything is on disk. */
  async finish(): Promise<void> {
    const directoryStart = this.offset;
    for (const e of this.entries) {
      const record = Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50, 0);
      record.writeUInt16LE((3 << 8) | 20, 4); // made by Unix, so the permissions below apply
      record.writeUInt16LE(20, 6);
      record.writeUInt16LE(0x0808, 8);
      record.writeUInt16LE(8, 10);
      record.writeUInt16LE(e.dosTime, 12);
      record.writeUInt16LE(e.dosDate, 14);
      record.writeUInt32LE(e.crc, 16);
      record.writeUInt32LE(e.compressed, 20);
      record.writeUInt32LE(e.size, 24);
      record.writeUInt16LE(e.name.length, 28);
      record.writeUInt32LE(((0o100644 << 16) >>> 0), 38);
      record.writeUInt32LE(e.offset, 42);
      await this.write(record);
      await this.write(e.name);
    }
    const directorySize = this.offset - directoryStart;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(directorySize, 12);
    end.writeUInt32LE(directoryStart, 16);
    await this.write(end);
    await this.close();
  }

  /** Closes the file without finishing the archive (the caller deletes it). */
  async close(): Promise<void> {
    if (this.out.closed) return;
    const closed = once(this.out, "close");
    this.out.end();
    await closed.catch(() => {});
    if (this.failure) throw this.failure;
  }
}
