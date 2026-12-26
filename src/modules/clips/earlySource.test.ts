import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clipSource, exportGate, uploadLabel, STILL_UPLOADING_ELSEWHERE } from './earlySource'

test('the uploading tab plays the clip from the local file, from its in to its out', () => {
  assert.deepEqual(clipSource({ startMs: 61_250, endMs: 92_000, localUrl: 'blob:x/1', serverUrl: null, fileIn: false }),
    { kind: 'local', src: 'blob:x/1#t=61.25,92', startS: 61.25, endS: 92 })
  // (still local once the upload is in: no download, no jump)
  assert.equal(clipSource({ startMs: 0, endMs: 1000, localUrl: 'blob:x/1', serverUrl: 'https://r2/x', fileIn: true }).kind, 'local')
})

test('another tab or device: still uploading, then from the server', () => {
  assert.deepEqual(clipSource({ startMs: 0, endMs: 30_000, localUrl: null, serverUrl: null, fileIn: false }),
    { kind: 'waiting', text: STILL_UPLOADING_ELSEWHERE })
  assert.deepEqual(clipSource({ startMs: 0, endMs: 30_000, localUrl: null, serverUrl: 'https://r2/x', fileIn: true }),
    { kind: 'server', src: 'https://r2/x', startS: 0, endS: 30 })
})

test('the local file lost mid-upload (null URL): waits for the server like another device', () => {
  assert.equal(clipSource({ startMs: 0, endMs: 30_000, localUrl: null, serverUrl: 'https://r2/x', fileIn: false }).kind, 'waiting')
})

test('the label: whole percent, never 100 while still uploading', () => {
  assert.equal(uploadLabel(64.9), 'Uploading 64 %…')
  assert.equal(uploadLabel(100), 'Uploading 99 %…')
  assert.equal(uploadLabel(-3), 'Uploading 0 %…')
})

test('Export: switch off → always open (today)', () => {
  assert.deepEqual(exportGate({ on: false, fileIn: false, local: { progress: 10, done: false } }), { state: 'open' })
  assert.deepEqual(exportGate({ on: false, fileIn: false, local: null }), { state: 'open' })
})

test('Export pressed at 64 % in the uploading tab waits with the %, open at 100 %', () => {
  assert.deepEqual(exportGate({ on: true, fileIn: false, local: { progress: 64, done: false }, queued: true }),
    { state: 'wait-here', label: 'Uploading 64 %…', queued: true })
  assert.deepEqual(exportGate({ on: true, fileIn: false, local: { progress: 100, done: true } }), { state: 'open' })
  assert.deepEqual(exportGate({ on: true, fileIn: true, local: null }), { state: 'open' })
})

test('Export from another tab or device while it uploads: locked with the reason', () => {
  assert.deepEqual(exportGate({ on: true, fileIn: false, local: null }), { state: 'wait-elsewhere', label: STILL_UPLOADING_ELSEWHERE })
})
