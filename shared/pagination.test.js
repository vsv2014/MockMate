import { describe, expect, it } from 'vitest'
import { cursorBeforeQuery, decodeCursor, encodeCursor } from './pagination.js'

describe('keyset pagination cursors', () => {
  it('round-trips the timestamp and unique identifier', () => {
    const row = { _id: '64f000000000000000000001', createdAt: new Date('2027-01-02T03:04:05.006Z') }
    const cursor = encodeCursor(row)
    expect(decodeCursor(cursor)).toEqual({ createdAt: row.createdAt, id: row._id })
    expect(cursorBeforeQuery(decodeCursor(cursor))).toEqual({
      $or: [
        { createdAt: { $lt: row.createdAt } },
        { createdAt: row.createdAt, _id: { $lt: row._id } },
      ],
    })
  })

  it('supports commercial string IDs containing separators', () => {
    const cursor = encodeCursor({ id: 'record|with|separators', createdAt: '2027-01-02T00:00:00.000Z' }, 'id')
    expect(decodeCursor(cursor).id).toBe('record|with|separators')
  })

  it.each([undefined, '', 'not-a-cursor', '2027-01-02T00:00:00.000Z', 'bad|id', '2027-01-02T00:00:00.000Z|']) (
    'rejects malformed cursor %s', value => {
      expect(() => decodeCursor(value)).toThrow('Invalid pagination cursor')
    },
  )
})
