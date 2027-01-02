/**
 * Stable keyset cursors for timestamped account data.
 *
 * A timestamp alone is not a cursor: many rows can share the same millisecond.
 * The opaque value carries both the timestamp and a unique row identifier. The
 * client URL-encodes the whole value; the server must validate it before using
 * it in a Mongo query.
 */
export function encodeCursor(row, idField = '_id') {
  const createdAt = row?.createdAt instanceof Date ? row.createdAt : new Date(row?.createdAt)
  const id = row?.[idField] ?? (idField === '_id' ? row?.id : undefined)
  if (Number.isNaN(createdAt.getTime()) || id === undefined || id === null || String(id) === '') {
    throw new TypeError('A cursor requires createdAt and a row identifier.')
  }
  return `${createdAt.toISOString()}|${String(id)}`
}

export function decodeCursor(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) {
    throw Object.assign(new Error('Invalid pagination cursor.'), { code: 'invalid_cursor' })
  }
  // The timestamp cannot contain `|`, while commercial IDs may. Split at the
  // first separator so those IDs round-trip without escaping.
  const separator = value.indexOf('|')
  if (separator < 1 || separator === value.length - 1) {
    throw Object.assign(new Error('Invalid pagination cursor.'), { code: 'invalid_cursor' })
  }
  const createdAt = new Date(value.slice(0, separator))
  const id = value.slice(separator + 1)
  if (Number.isNaN(createdAt.getTime()) || !id || /[\u0000-\u001f]/.test(id)) {
    throw Object.assign(new Error('Invalid pagination cursor.'), { code: 'invalid_cursor' })
  }
  return { createdAt, id }
}

/** Descending `(createdAt, id)` ordering: rows strictly before the cursor. */
export function cursorBeforeQuery(cursor, idField = '_id') {
  return {
    $or: [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, [idField]: { $lt: cursor.id } },
    ],
  }
}

export const CURSOR_SORT = Object.freeze({ createdAt: -1, _id: -1 })
export const CURSOR_SORT_BY_ID = Object.freeze({ createdAt: -1, id: -1 })
