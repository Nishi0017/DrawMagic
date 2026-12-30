import type { Sheet } from '../parchment/sheet.ts'
import { recognizeSheet } from './recognize.ts'

self.onmessage = ({ data }: MessageEvent<{ revision: number; sheet: Sheet }>) => {
  const start = performance.now()
  const shapes = recognizeSheet(data.sheet)
  self.postMessage({ revision: data.revision, shapes, analysisMs: performance.now() - start })
}
