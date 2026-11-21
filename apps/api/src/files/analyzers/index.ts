import type { AnalyzerKey } from '../registry';
import type { AnalysisResult, AnalyzerInput } from './types';
import { analyze3mf, analyzeBrep, analyzeObj, analyzeStl } from './mesh-formats';
import { analyzeDxf } from './dxf';
import { analyzeGerberZip } from './gerber';

export function runAnalyzer(key: AnalyzerKey, input: AnalyzerInput): Promise<AnalysisResult> {
  switch (key) {
    case 'stl':
      return analyzeStl(input);
    case 'obj':
      return analyzeObj(input);
    case '3mf':
      return analyze3mf(input);
    case 'step':
      return analyzeBrep(input, 'step');
    case 'iges':
      return analyzeBrep(input, 'iges');
    case 'dxf':
      return analyzeDxf(input);
    case 'gerber-zip':
      return analyzeGerberZip(input);
  }
}
