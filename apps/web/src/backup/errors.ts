/** The file is not a backup this app can read: wrong shape, unknown version, unexpected contents. */
export class BackupFormatError extends Error {
  override name = "BackupFormatError";
}

/** Decryption failed: the key is wrong or the file was changed. The two cannot be told apart. */
export class BackupKeyError extends Error {
  override name = "BackupKeyError";
  constructor() {
    super("The recovery key does not open this backup, or the file has been changed.");
  }
}
