const fs = require('node:fs');
const path = require('node:path');

/**
 * Resolves files inside the top-level shared/ directory for both local dev/test
 * checkouts and packaged Electron builds where extraResources are placed in resources/shared/.
 */
function resolveSharedFile(fileName) {
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', 'shared', fileName),
    process.resourcesPath ? path.join(process.resourcesPath, 'shared', fileName) : '',
    path.resolve(__dirname, '..', 'shared', fileName),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(`Unable to locate shared module: ${fileName}`);
}

module.exports = {
  resolveSharedFile,
};
