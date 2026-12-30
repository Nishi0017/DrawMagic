import type { Sheet } from '../parchment/sheet.ts'
import { createRelationAnalyzer } from '../relations/analyze.ts'
import { recognizeSheet } from './recognize.ts'

const analyzeRelations = createRelationAnalyzer()

self.onmessage = ({ data }: MessageEvent<{ revision: number; sheet: Sheet }>) => {
  const start = performance.now()
  const shapes = recognizeSheet(data.sheet)
  const relationsStart = performance.now()
  const structure = analyzeRelations(data.sheet, shapes)
  const end = performance.now()
  self.postMessage({
    revision: data.revision, shapes, structure,
    analysisMs: end - start, relationMs: end - relationsStart,
  })
}
