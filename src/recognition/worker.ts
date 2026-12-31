import { createSheetAnalyzer } from './analyze.ts'
import type { AnalysisRequest } from './protocol.ts'

const analyze = createSheetAnalyzer()
self.onmessage = ({ data }: MessageEvent<AnalysisRequest>) => self.postMessage(analyze(data))
