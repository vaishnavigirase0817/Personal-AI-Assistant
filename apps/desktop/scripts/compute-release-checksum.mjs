import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Computes exact byte size and lowercase SHA-256 hex digest for a release installer binary
 * using streaming I/O so large installers never buffer into JS heap.
 * Usage: node scripts/compute-release-checksum.mjs <path-to-installer>
 */
export async function computeFileChecksumAndSize(filePath) {
  const resolved = path.resolve(filePath);
  const stat = await fs.promises.stat(resolved);
  if (!stat.isFile()) {
    throw new Error(`Target path is not a regular file: ${resolved}`);
  }

  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(resolved);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', resolve);
    stream.on('error', reject);
  });

  const sha256 = hash.digest('hex');
  const fileSizeMb = (stat.size / (1024 * 1024)).toFixed(1);
  return {
    fileName: path.basename(resolved),
    filePath: resolved,
    fileSizeBytes: stat.size,
    fileSizeDisplay: `${fileSizeMb} MB`,
    sha256,
  };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const targetArg = process.argv[2];
  if (!targetArg) {
    console.error('Usage: node scripts/compute-release-checksum.mjs <path-to-installer>');
    process.exit(1);
  }
  computeFileChecksumAndSize(targetArg)
    .then((info) => {
      console.log(JSON.stringify(info, null, 2));
    })
    .catch((err) => {
      console.error(err.message || String(err));
      process.exit(1);
    });
}
