/// <reference types="vite/client" />

import type {
  AIAnalyzeImagePayload,
  AIAnalyzeImageResult,
  AIConnectionResult,
  AIGlobalSelectionPayload,
  AIGlobalSelectionResult,
  AIProductInfoExtractionPayload,
  AIProductInfoExtractionResult,
  AIPublicationContentPayload,
  AIPublicationContentResult,
  AISettingsInput,
  AISettingsState,
  FolderScanResult
} from '../../shared/types'

declare global {
  interface Window {
    zeson?: {
      selectProductFolder: () => Promise<FolderScanResult | null>
      getAISettings: () => Promise<AISettingsState>
      saveAISettings: (settings: AISettingsInput) => Promise<AISettingsState>
      testAIConnection: () => Promise<AIConnectionResult>
      analyzeImageWithAI: (payload: AIAnalyzeImagePayload) => Promise<AIAnalyzeImageResult>
      selectGlobalImageAssetsWithAI: (payload: AIGlobalSelectionPayload) => Promise<AIGlobalSelectionResult>
      extractProductInfoWithAI: (payload: AIProductInfoExtractionPayload) => Promise<AIProductInfoExtractionResult>
      generatePublicationContentWithAI: (payload: AIPublicationContentPayload) => Promise<AIPublicationContentResult>
    }
  }
}
