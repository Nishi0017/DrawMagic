import { evaluateMagicCircle } from '../evaluation/evaluate.ts'
import { generateMagic } from '../magic/generate.ts'
import type { AnalysisRequest, AnalysisResult } from './protocol.ts'
import { createRelationAnalyzer } from '../relations/analyze.ts'
import { recognizeSheet } from './recognize.ts'

const analyzeRelations = createRelationAnalyzer()

self.onmessage = ({ data }: MessageEvent<AnalysisRequest>) => {
  const start = performance.now()
  const shapes = recognizeSheet(data.sheet)
  const relationsStart = performance.now()
  const structure = analyzeRelations(data.sheet, shapes)
  const evaluationStart = performance.now()
  const evaluation = evaluateMagicCircle(data.sheet, shapes, structure)
  const magicStart = performance.now()
  const magic = generateMagic(data.sheet, shapes, structure, evaluation)
  const end = performance.now()
  self.postMessage({
    revision: data.revision, shapes, structure, evaluation, magic,
    analysisMs: end - start, relationMs: evaluationStart - relationsStart, evaluationMs: magicStart - evaluationStart, magicMs: end - magicStart,
  } satisfies AnalysisResult)
}
