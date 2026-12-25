import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, normalize } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { fail, object, SafeError } from "./evidence.ts";

const table = "pi.harness.durable:entries";
const index = `${table}:by_conversation`;

function regularFile(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) fail("unsupported_roam_source");
  return stat;
}

export function openRoamStore(path: string): DatabaseSync {
  if (!isAbsolute(path) || normalize(path) !== path || !path.endsWith(".sqlite"))
    fail("invalid_roam_locator");
  try {
    if (realpathSync(path) !== path) fail("invalid_roam_locator");
    const stat = regularFile(path);
    if (!stat) fail("roam_source_unavailable");
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const header = Buffer.alloc(100);
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || stat.dev !== opened.dev || stat.ino !== opened.ino)
        fail("roam_source_unavailable");
      if (readSync(fd, header, 0, header.length, 0) !== header.length)
        fail("unsupported_roam_source");
      const encodedPageSize = header.readUInt16BE(16);
      const pageSize = encodedPageSize === 1 ? 65_536 : encodedPageSize;
      if (pageSize < 512 || pageSize > 65_536 || (pageSize & (pageSize - 1)) !== 0)
        fail("unsupported_roam_source");
      if (
        opened.size % pageSize !== 0 ||
        (header.readUInt32BE(24) === header.readUInt32BE(92) &&
          opened.size < header.readUInt32BE(28) * pageSize)
      )
        fail("truncated_roam_source");
    } finally {
      closeSync(fd);
    }
    if (header.toString("ascii", 0, 16) !== "SQLite format 3\0") fail("unsupported_roam_source");
    const mode = header[18];
    const wal = regularFile(`${path}-wal`);
    const shm = regularFile(`${path}-shm`);
    if (regularFile(`${path}-journal`)) fail("roam_journal_unavailable");
    if (mode !== header[19] || (mode !== 1 && mode !== 2)) fail("unsupported_roam_source");
    if (mode === 2 ? !wal || !shm : wal || shm) fail("roam_wal_unavailable");

    const uri = pathToFileURL(path);
    // Use SQLite locking and the existing WAL index. A writable SHM mapping can
    // change read marks even when the main database was opened read-only.
    uri.searchParams.set("readonly_shm", "1");
    return new DatabaseSync(uri, { readOnly: true, defensive: true });
  } catch (error) {
    if (error instanceof SafeError) throw error;
    return fail("roam_source_unavailable");
  }
}

export function entries(
  db: DatabaseSync,
  conversation: number,
  through: number | undefined,
  max: number,
) {
  const columns = db.prepare(`PRAGMA main.table_info("${table}")`).all();
  const required = ["id", "conversation_id", "commit_seq", "record", "record$v", "$v"];
  if (
    db.prepare(`SELECT type FROM pragma_table_list(?) WHERE schema = 'main'`).get(table)?.type !==
      "table" ||
    required.some(
      (name) =>
        !columns.some(
          (col) => col.name === name && col.type === (name === "record" ? "TEXT" : "INTEGER"),
        ),
    ) ||
    columns.find((col) => col.name === "id")?.pk !== 1 ||
    db.prepare("PRAGMA main.encoding").get()?.encoding !== "UTF-8" ||
    db
      .prepare(`PRAGMA main.index_info("${index}")`)
      .all()
      .map((col) => col.name)
      .join(",") !== "conversation_id,id"
  )
    fail("unsupported_roam_schema");
  // The native index bounds this scan to the requested conversation and ID range.
  // octet_length can measure a TEXT/BLOB column without reading its overflow pages.
  const rows = db
    .prepare(`
    SELECT id, "$v" AS row_version, "record$v" AS record_version,
      typeof(record) AS storage_type, octet_length(record) AS bytes
    FROM main."${table}" INDEXED BY "${index}"
    WHERE conversation_id = ? AND id <= ? ORDER BY id LIMIT ?
  `)
    .all(conversation, through ?? 9_223_372_036_854_775_807n, max + 1);
  if (!rows.length) fail("no_roam_entries");
  if (rows.length > max) fail("roam_record_budget_exceeded");
  return rows.map((row) => {
    if (row.row_version !== 1 || row.record_version !== 1) fail("unsupported_roam_record_version");
    if (
      typeof row.id !== "number" ||
      !Number.isSafeInteger(row.id) ||
      row.id < 1 ||
      row.storage_type !== "text" ||
      typeof row.bytes !== "number" ||
      row.bytes < 1
    )
      fail("invalid_roam_record");
    return { id: row.id, bytes: row.bytes };
  });
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
export function entryReader(db: DatabaseSync, conversation: number) {
  const statement = db.prepare(
    `SELECT CAST(record AS BLOB) AS bytes FROM main."${table}" WHERE id = ? AND conversation_id = ?`,
  );
  return (id: number) => {
    const raw = statement.get(id, conversation)?.bytes;
    if (!(raw instanceof Uint8Array)) fail("invalid_roam_record");
    let record: unknown;
    try {
      record = JSON.parse(utf8.decode(raw));
    } catch {
      fail("invalid_roam_record");
    }
    if (
      !object(record) ||
      record.id !== id ||
      record.conversationId !== conversation ||
      typeof record.kind !== "string"
    )
      fail("invalid_roam_record");
    return record;
  };
}
