import { contextBridge, ipcRenderer } from 'electron'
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
} from '../shared/types'

const zesonApi = {
  selectProductFolder: (): Promise<FolderScanResult | null> => ipcRenderer.invoke('folder:select'),
  getAISettings: (): Promise<AISettingsState> => ipcRenderer.invoke('ai:get-settings'),
  saveAISettings: (settings: AISettingsInput): Promise<AISettingsState> => ipcRenderer.invoke('ai:save-settings', settings),
  testAIConnection: (): Promise<AIConnectionResult> => ipcRenderer.invoke('ai:test-connection'),
  analyzeImageWithAI: (payload: AIAnalyzeImagePayload): Promise<AIAnalyzeImageResult> => ipcRenderer.invoke('ai:analyze-image', payload),
  selectGlobalImageAssetsWithAI: (payload: AIGlobalSelectionPayload): Promise<AIGlobalSelectionResult> =>
    ipcRenderer.invoke('ai:select-global-image-assets', payload),
  extractProductInfoWithAI: (payload: AIProductInfoExtractionPayload): Promise<AIProductInfoExtractionResult> =>
    ipcRenderer.invoke('ai:extract-product-info', payload),
  generatePublicationContentWithAI: (payload: AIPublicationContentPayload): Promise<AIPublicationContentResult> =>
    ipcRenderer.invoke('ai:generate-publication-content', payload)
}

contextBridge.exposeInMainWorld('zeson', zesonApi)
