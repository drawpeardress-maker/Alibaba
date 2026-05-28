import {
  BrainCircuit,
  CheckCircle2,
  ClipboardCheck,
  FileQuestion,
  FileText,
  FolderOpen,
  Image,
  Layers3,
  PackageSearch,
  Settings,
  Sparkles,
  Video
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import type { AIConnectionResult, AIConnectionStatus, AIProvider, AISettingsState, AssetFile, FolderScanResult, ProductRecognition } from '../../shared/types'
import { ImagePreviewDialog } from './ImagePreviewDialog'
import ProductInfoVerificationPage from './ProductInfoVerificationPage'
import Step2Page from './Step2Page'

type StepId = 1 | 2 | 3 | 4
type AssetFilter = 'all' | 'image' | 'video' | 'root' | 'subfolder'

interface AIConnectionViewState {
  status: AIConnectionStatus
  message: string
  detail?: string
}

const steps: Array<{
  id: StepId
  title: string
  description: string
  icon: typeof FolderOpen
}> = [
  {
    id: 1,
    title: '导入产品素材',
    description: '选择文件夹并递归读取素材',
    icon: FolderOpen
  },
  {
    id: 2,
    title: '素材识别与整理',
    description: '图片分类与素材包整理',
    icon: Layers3
  },
  {
    id: 3,
    title: 'AI适配研究',
    description: '车型适配范围研究',
    icon: BrainCircuit
  },
  {
    id: 4,
    title: '商品资料审核',
    description: '标题属性卖点审核',
    icon: ClipboardCheck
  }
]

const placeholderContent: Record<Exclude<StepId, 1 | 2>, { title: string; body: string; icon: typeof Sparkles }> = {
  3: {
    title: 'AI适配研究',
    body: '后续这里将实现 AI 研究该产品除基础车型外，还可能适配哪些底盘、年份、前后期与车型版本。当前版本先占位。',
    icon: BrainCircuit
  },
  4: {
    title: '商品资料审核',
    body: '后续这里将实现国际站标题、10条自定义属性、最多5条PRODUCT HIGHLIGHTS、关键词及中文翻译的生成与审核。当前版本先占位。',
    icon: ClipboardCheck
  }
}

const CUSTOM_MODEL_VALUE = '__custom_model__'

const modelPresets: Record<AIProvider, Array<{ value: string; label: string; note: string }>> = {
  openai: [
    { value: 'gpt-4.1-mini', label: 'GPT-4.1 mini', note: '默认，适合图片识别和文本生成' },
    { value: 'gpt-4.1', label: 'GPT-4.1', note: '质量更高，成本和耗时更高' },
    { value: 'gpt-4o-mini', label: 'GPT-4o mini', note: '可作为兼容备选' },
    { value: 'gpt-4o', label: 'GPT-4o', note: '可作为兼容备选' }
  ],
  bailian: [
    { value: 'qwen-vl-plus', label: 'Qwen-VL Plus', note: '默认，适合图片识别' },
    { value: 'qwen-vl-max', label: 'Qwen-VL Max', note: '视觉质量更高，需确认百炼已开通' },
    { value: 'qwen-plus', label: 'Qwen Plus', note: '文本模型，不适合图片识别' },
    { value: 'qwen-max', label: 'Qwen Max', note: '文本模型，不适合图片识别' }
  ],
  deepseek: [
    { value: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash', note: '当前默认文本测试模型' },
    { value: 'deepseek-chat', label: 'DeepSeek Chat', note: '文本模型' },
    { value: 'deepseek-reasoner', label: 'DeepSeek Reasoner', note: '推理文本模型' }
  ]
}

function defaultModelForProvider(provider: AIProvider): string {
  return modelPresets[provider][0]?.value ?? 'gpt-4.1-mini'
}

function modelSelectValue(provider: AIProvider, model: string): string {
  return modelPresets[provider].some((item) => item.value === model) ? model : CUSTOM_MODEL_VALUE
}

function providerDisplayName(provider: AIProvider): string {
  if (provider === 'bailian') {
    return '阿里云百炼'
  }

  if (provider === 'deepseek') {
    return 'DeepSeek'
  }

  return 'OpenAI'
}

function selectionStorageKeyFor(folderPath: string): string {
  return `zeson:module1:global-image-selection:${folderPath}`
}

function hasConfirmedGlobalSelection(folderPath?: string): boolean {
  if (!folderPath) {
    return false
  }

  try {
    const raw = localStorage.getItem(selectionStorageKeyFor(folderPath))
    if (!raw) {
      return false
    }

    return Boolean((JSON.parse(raw) as { confirmed?: boolean }).confirmed)
  } catch {
    return false
  }
}

function identifyProduct(folderPath?: string): ProductRecognition {
  const pending = '待确认'

  if (!folderPath) {
    return {
      brand: pending,
      series: pending,
      chassis: pending,
      productName: pending,
      englishType: pending,
      productForm: pending,
      material: 'Real Carbon Fiber',
      style: pending
    }
  }

  const segments = folderPath.split(/[\\/]+/).filter(Boolean)
  const [brand = pending, series = pending, chassis = pending, productName = pending] = segments.slice(-4)
  const isHood = productName.includes('机盖')
  const isCsStyle = productName.toUpperCase().includes('CS')

  return {
    brand,
    series,
    chassis,
    productName,
    englishType: isHood ? 'Hood' : pending,
    productForm: isHood ? 'Replacement Hood' : pending,
    material: 'Real Carbon Fiber',
    style: isCsStyle ? 'CS Style' : pending
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }

  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function isBailianVisionModelName(model: string): boolean {
  const normalized = model.trim().toLowerCase()

  return /(^|[-_.])vl($|[-_.])/.test(normalized) || normalized.includes('vision') || normalized.startsWith('qvq')
}

function App(): ReactElement {
  const [activeStep, setActiveStep] = useState<StepId>(1)
  const [scanResult, setScanResult] = useState<FolderScanResult | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [flowNotice, setFlowNotice] = useState('')
  const [showAISettings, setShowAISettings] = useState(false)
  const [aiSettings, setAISettings] = useState<AISettingsState>({ hasApiKey: false, maskedApiKey: '', provider: 'openai', baseURL: '', model: 'gpt-4.1-mini' })
  const [aiConnection, setAIConnection] = useState<AIConnectionViewState>({
    status: 'unconfigured',
    message: '未配置'
  })
  const recognition = useMemo(() => identifyProduct(scanResult?.path), [scanResult])

  useEffect(() => {
    window.zeson?.getAISettings().then((state) => {
      setAISettings(state)
      setAIConnection({
        status: state.hasApiKey ? 'pending' : 'unconfigured',
        message: state.hasApiKey ? '已配置，待测试' : '未配置'
      })
    })
  }, [])

  useEffect(() => {
    if (activeStep >= 3 && scanResult && !hasConfirmedGlobalSelection(scanResult.path)) {
      setActiveStep(2)
      setFlowNotice('请先在步骤2完成“AI精选做图素材”并确认精选结果，再进入步骤3。')
    }
  }, [activeStep, scanResult])

  function handleStepClick(stepId: StepId): void {
    if (stepId >= 3 && scanResult && !hasConfirmedGlobalSelection(scanResult.path)) {
      setActiveStep(2)
      setFlowNotice('当前流程应先回到步骤2：完成“AI精选做图素材”并人工确认精选结果。')
      return
    }

    setFlowNotice('')
    setActiveStep(stepId)
  }

  async function handleSelectFolder(): Promise<void> {
    setIsLoading(true)
    setErrorMessage('')

    try {
      if (!window.zeson) {
        setErrorMessage('请在 Electron 桌面端运行后选择产品素材文件夹。')
        return
      }

      const result = await window.zeson.selectProductFolder()
      if (result) {
        setScanResult(result)
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '读取文件夹失败，请重新选择。')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-panel">
          <div className="brand-mark">Z</div>
          <div>
            <div className="brand-name">ZESON</div>
            <div className="brand-subtitle">国际站发品自动化系统</div>
          </div>
        </div>

        <div className="module-label">模块 1 · 商品素材识别、整理与资料生成</div>

        <nav className="step-nav" aria-label="模块步骤">
          {steps.map((step) => {
            const Icon = step.icon
            const isActive = activeStep === step.id

            return (
              <button
                className={`step-button ${isActive ? 'active' : ''}`}
                key={step.id}
                onClick={() => handleStepClick(step.id)}
                type="button"
              >
                <span className="step-index">{step.id}</span>
                <span className="step-icon">
                  <Icon size={18} strokeWidth={1.8} />
                </span>
                <span className="step-copy">
                  <span>{step.title}</span>
                  <small>{step.description}</small>
                </span>
              </button>
            )
          })}
        </nav>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">当前模块</p>
            <h1>商品素材识别、整理与资料生成</h1>
          </div>
          <div className="topbar-actions">
            <button className="ai-settings-button" onClick={() => setShowAISettings((value) => !value)} type="button">
              <Settings size={16} />
              AI设置
            </button>
            <div className="version-badge">
              <CheckCircle2 size={16} />
              第一版基础框架
            </div>
          </div>
        </header>

        {showAISettings ? (
          <AISettingsPanel
            connection={aiConnection}
            onConnectionChange={setAIConnection}
            onSettingsChange={setAISettings}
            settings={aiSettings}
          />
        ) : null}

        {flowNotice ? <div className="notice warning flow-notice">{flowNotice}</div> : null}

        {activeStep === 1 ? (
          <ImportStep
            errorMessage={errorMessage}
            isLoading={isLoading}
            onSelectFolder={handleSelectFolder}
            recognition={recognition}
            scanResult={scanResult}
          />
        ) : activeStep === 2 ? (
          <Step2Page
            aiReady={aiConnection.status === 'success'}
            aiStatus={aiConnection.status}
            aiStatusMessage={aiConnection.message}
            recognition={recognition}
            scanResult={scanResult}
          />
        ) : activeStep === 3 ? (
          <ProductInfoVerificationPage
            aiReady={aiConnection.status === 'success'}
            aiStatus={aiConnection.status}
            aiStatusMessage={aiConnection.message}
            recognition={recognition}
            scanResult={scanResult}
          />
        ) : (
          <PlaceholderStep step={activeStep} />
        )}
      </main>
    </div>
  )
}

interface ImportStepProps {
  errorMessage: string
  isLoading: boolean
  onSelectFolder: () => void
  recognition: ProductRecognition
  scanResult: FolderScanResult | null
}

function AISettingsPanel({
  connection,
  onConnectionChange,
  onSettingsChange,
  settings
}: {
  connection: AIConnectionViewState
  onConnectionChange: (state: AIConnectionViewState) => void
  onSettingsChange: (settings: AISettingsState) => void
  settings: AISettingsState
}): ReactElement {
  const [apiKey, setApiKey] = useState('')
  const [provider, setProvider] = useState<AIProvider>(settings.provider)
  const [baseURL, setBaseURL] = useState(settings.baseURL)
  const [model, setModel] = useState(settings.model)
  const [isBusy, setIsBusy] = useState(false)
  const isBailianTextModel = provider === 'bailian' && model.trim() !== '' && !isBailianVisionModelName(model)
  const modelOptions = modelPresets[provider]
  const selectedModelValue = modelSelectValue(provider, model)
  const isCustomModel = selectedModelValue === CUSTOM_MODEL_VALUE

  useEffect(() => {
    setProvider(settings.provider)
    setBaseURL(settings.baseURL)
    setModel(settings.model)
  }, [settings.baseURL, settings.model, settings.provider])

  function handleProviderChange(nextProvider: AIProvider): void {
    setProvider(nextProvider)
    setBaseURL(
      nextProvider === 'deepseek'
        ? 'https://api.deepseek.com'
        : nextProvider === 'bailian'
          ? 'https://dashscope.aliyuncs.com/compatible-mode/v1'
          : ''
    )
    setModel(defaultModelForProvider(nextProvider))
    onConnectionChange({ status: 'pending', message: '已切换服务商，请保存后再测试。' })
  }

  function handleModelSelect(nextModel: string): void {
    if (nextModel === CUSTOM_MODEL_VALUE) {
      setModel(modelOptions.some((item) => item.value === model) ? '' : model)
      onConnectionChange({ status: 'pending', message: '已切换为自定义模型，请保存后再测试。' })
      return
    }

    setModel(nextModel)
    onConnectionChange({ status: 'pending', message: '已切换模型，请保存后再测试。' })
  }

  async function handleSave(): Promise<void> {
    if (!window.zeson) {
      onConnectionChange({ status: 'failed', message: '请在 Electron 桌面端使用 AI 设置。' })
      return
    }

    if (!apiKey.trim() && !settings.hasApiKey) {
      onConnectionChange({ status: 'unconfigured', message: '请输入 API Key。' })
      return
    }

    setIsBusy(true)
    try {
      const nextSettings = await window.zeson.saveAISettings({ apiKey, provider, baseURL, model })
      onSettingsChange(nextSettings)
      setApiKey('')
      onConnectionChange({ status: 'pending', message: '已保存，请测试连接。' })
    } finally {
      setIsBusy(false)
    }
  }

  async function handleTest(): Promise<void> {
    if (!window.zeson) {
      onConnectionChange({ status: 'failed', message: '请在 Electron 桌面端使用 AI 设置。' })
      return
    }

    if (!apiKey.trim() && !settings.hasApiKey) {
      onConnectionChange({ status: 'unconfigured', message: '请输入 API Key。' })
      return
    }

    setIsBusy(true)
    onConnectionChange({ status: 'testing', message: `正在测试连接：${providerDisplayName(provider)} / ${model || defaultModelForProvider(provider)}，OpenAI 最长等待 90 秒` })
    try {
      const nextSettings = await window.zeson.saveAISettings({ apiKey, provider, baseURL, model })
      onSettingsChange(nextSettings)
      setApiKey('')
      const result: AIConnectionResult = await window.zeson.testAIConnection()
      onConnectionChange({
        status: result.ok ? 'success' : 'failed',
        message: result.message,
        detail: result.detail
      })
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <section className="card ai-settings-panel">
      <div>
        <div className="card-heading">
          <Settings size={18} />
          <h3>AI 设置</h3>
        </div>
        <p className="card-note">API Key 仅保存到当前电脑的应用配置中，不会写入产品素材文件夹。该配置将用于素材分类、做图素材精选、适配研究和商品资料生成。</p>
      </div>

      <div className="effective-ai-config">
        <div>
          <span>当前服务商</span>
          <strong>{providerDisplayName(settings.provider)}</strong>
        </div>
        <div>
          <span>当前 Base URL</span>
          <strong>{settings.baseURL || 'OpenAI 默认地址'}</strong>
        </div>
        <div>
          <span>当前模型</span>
          <strong>{settings.model}</strong>
        </div>
        <div>
          <span>配置适用范围</span>
          <strong>素材分类 / 做图精选 / 适配研究 / 商品资料生成</strong>
        </div>
      </div>

      <div className="ai-settings-form extended">
        <label className="provider-field">
          <span>AI 服务商</span>
          <select onChange={(event) => handleProviderChange(event.target.value as AIProvider)} value={provider}>
            <option value="openai">OpenAI（图片识别 / 全局精选）</option>
            <option value="deepseek">DeepSeek（文本接口 / 连接测试）</option>
            <option value="bailian">阿里云百炼（Qwen-VL 图片识别）</option>
          </select>
        </label>
        <label>
          <span>API Key</span>
          <input
            autoComplete="off"
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={settings.hasApiKey ? 'API Key：已配置' : '请输入 API Key'}
            type="password"
            value={apiKey}
          />
        </label>
        <label>
          <span>Base URL</span>
          <input onChange={(event) => setBaseURL(event.target.value)} placeholder="OpenAI 可留空；其他服务商自动填入默认地址" value={baseURL} />
        </label>
        <label>
          <span>模型</span>
          <select onChange={(event) => handleModelSelect(event.target.value)} value={selectedModelValue}>
            {modelOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label} - {option.note}
              </option>
            ))}
            <option value={CUSTOM_MODEL_VALUE}>自定义模型名</option>
          </select>
        </label>
        {isCustomModel ? (
          <label className="custom-model-field">
            <span>自定义模型名</span>
            <input
              onChange={(event) => setModel(event.target.value)}
              placeholder={provider === 'deepseek' ? 'deepseek-chat' : provider === 'bailian' ? 'qwen-vl-plus' : 'gpt-4.1-mini'}
              value={model}
            />
          </label>
        ) : null}
        <div className="ai-settings-status">
          <span>连接状态</span>
          <strong>{connection.message}</strong>
        </div>
        <button className="secondary-action" disabled={isBusy} onClick={handleSave} type="button">
          保存到本机
        </button>
        <button className="secondary-action strong" disabled={isBusy || !settings.hasApiKey} onClick={handleTest} type="button">
          测试连接
        </button>
      </div>
      {provider === 'deepseek' ? (
        <div className="ai-error-detail neutral">
          <span>DeepSeek 接口说明</span>
          <p>DeepSeek 已接入文本接口和连接测试；当前图片识别请使用 OpenAI 或阿里云百炼视觉模型。</p>
        </div>
      ) : null}
      {provider === 'bailian' ? (
        <div className="ai-error-detail neutral">
          <span>阿里云百炼接口说明</span>
          <p>百炼已接入 OpenAI 兼容视觉模型，建议使用 qwen-vl-plus 或其他已开通的 Qwen-VL 模型。</p>
        </div>
      ) : null}
      {isBailianTextModel ? (
        <div className="ai-error-detail warning">
          <span>当前模型不适合图片识别</span>
          <p>你当前填写的是 {model}。该模型通常用于文本任务；图片识别会自动改用 qwen-vl-plus，建议将模型字段改为 qwen-vl-plus。</p>
        </div>
      ) : null}
      {connection.detail ? (
        <div className="ai-error-detail">
          <span>错误详情</span>
          <p>{connection.detail}</p>
        </div>
      ) : null}
    </section>
  )
}
function ImportStep({ errorMessage, isLoading, onSelectFolder, recognition, scanResult }: ImportStepProps): ReactElement {
  return (
    <div className="import-layout">
      <section className="primary-column">
        <div className="card import-card">
          <div>
            <p className="section-kicker">步骤 1</p>
            <h2>导入产品素材</h2>
            <p>读取单个产品文件夹中的图片、视频、其他文件与所有下级子文件夹。</p>
          </div>
          <button className="primary-action" disabled={isLoading} onClick={onSelectFolder} type="button">
            <FolderOpen size={18} />
            {isLoading ? '正在读取素材' : '选择产品素材文件夹'}
          </button>
        </div>

        {errorMessage ? <div className="notice error">{errorMessage}</div> : null}

        <div className="card path-card">
          <div className="card-heading">
            <FileText size={18} />
            <h3>路径信息</h3>
          </div>
          <div className="path-display">{scanResult?.path ?? '尚未选择产品素材文件夹'}</div>
        </div>

        <AssetPreview scanResult={scanResult} />
      </section>

      <aside className="side-column">
        <StatsPanel scanResult={scanResult} />
        <RecognitionPanel recognition={recognition} />
        <FolderPanel scanResult={scanResult} />
      </aside>
    </div>
  )
}

function StatsPanel({ scanResult }: { scanResult: FolderScanResult | null }): ReactElement {
  const stats = [
    { label: '文件总数', value: scanResult?.totals.files ?? 0 },
    { label: '图片数量', value: scanResult?.totals.images ?? 0 },
    { label: '视频数量', value: scanResult?.totals.videos ?? 0 },
    { label: '其他文件', value: scanResult?.totals.others ?? 0 }
  ]

  return (
    <div className="stats-grid">
      {stats.map((item) => (
        <div className="stat-card" key={item.label}>
          <span>{item.label}</span>
          <strong>{item.value}</strong>
        </div>
      ))}
    </div>
  )
}

function RecognitionPanel({ recognition }: { recognition: ProductRecognition }): ReactElement {
  const fields = [
    ['品牌', recognition.brand],
    ['车系', recognition.series],
    ['底盘代码', recognition.chassis],
    ['产品名称', recognition.productName],
    ['产品英文类型', recognition.englishType],
    ['产品形式', recognition.productForm],
    ['默认材质', recognition.material],
    ['款式', recognition.style]
  ]

  return (
    <div className="card recognition-card">
      <div className="card-heading">
        <PackageSearch size={18} />
        <h3>基础产品识别结果</h3>
      </div>
      <p className="card-note">按路径后四级目录推断：品牌 &gt; 车系 &gt; 底盘代码 &gt; 产品名称。</p>
      <div className="field-list">
        {fields.map(([label, value]) => (
          <div className="field-row" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
    </div>
  )
}

function FolderPanel({ scanResult }: { scanResult: FolderScanResult | null }): ReactElement {
  return (
    <div className="card folder-card">
      <div className="card-heading">
        <FolderOpen size={18} />
        <h3>子文件夹</h3>
      </div>
      {scanResult && scanResult.folders.length > 0 ? (
        <div className="folder-list">
          {scanResult.folders.map((folder) => (
            <span className="folder-chip" key={folder.path} title={folder.relativePath}>
              {folder.relativePath}
            </span>
          ))}
        </div>
      ) : (
        <div className="empty-compact">暂无子文件夹</div>
      )}
    </div>
  )
}

function AssetPreview({ scanResult }: { scanResult: FolderScanResult | null }): ReactElement {
  const [activeFilter, setActiveFilter] = useState<AssetFilter>('all')
  const [previewFile, setPreviewFile] = useState<AssetFile | null>(null)
  const mediaItems = useMemo(() => (scanResult ? [...scanResult.images, ...scanResult.videos] : []), [scanResult])
  const filteredItems = useMemo(() => {
    if (activeFilter === 'image') {
      return mediaItems.filter((file) => file.type === 'image')
    }

    if (activeFilter === 'video') {
      return mediaItems.filter((file) => file.type === 'video')
    }

    if (activeFilter === 'root') {
      return mediaItems.filter((file) => !file.isFromSubfolder)
    }

    if (activeFilter === 'subfolder') {
      return mediaItems.filter((file) => file.isFromSubfolder)
    }

    return mediaItems
  }, [activeFilter, mediaItems])

  const filters: Array<{ id: AssetFilter; label: string; count: number }> = [
    { id: 'all', label: '全部', count: mediaItems.length },
    { id: 'image', label: '图片', count: scanResult?.totals.images ?? 0 },
    { id: 'video', label: '视频', count: scanResult?.totals.videos ?? 0 },
    { id: 'root', label: '根目录', count: mediaItems.filter((file) => !file.isFromSubfolder).length },
    { id: 'subfolder', label: '子文件夹素材', count: mediaItems.filter((file) => file.isFromSubfolder).length }
  ]

  return (
    <div className="card preview-card">
      <div className="preview-head">
        <div className="card-heading">
          <Image size={18} />
          <h3>素材预览区</h3>
        </div>

        {scanResult ? (
          <div className="filter-tabs" aria-label="素材筛选">
            {filters.map((filter) => (
              <button
                className={`filter-tab ${activeFilter === filter.id ? 'active' : ''}`}
                key={filter.id}
                onClick={() => setActiveFilter(filter.id)}
                type="button"
              >
                <span>{filter.label}</span>
                <strong>{filter.count}</strong>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {scanResult ? (
        <>
          <div className="preview-scroll">
            {filteredItems.length > 0 ? (
              <div className="asset-grid">
                {filteredItems.map((file) =>
                  file.type === 'image' ? (
                    <ImageTile file={file} key={file.path} onPreview={setPreviewFile} />
                  ) : (
                    <VideoTile file={file} key={file.path} />
                  )
                )}
              </div>
            ) : (
              <EmptyState title="当前筛选下没有素材" body="请选择其他筛选标签查看当前产品文件夹中的图片或视频。" />
            )}
          </div>
          {scanResult.totals.others > 0 ? (
            <div className="other-note">已统计 {scanResult.totals.others} 个其他文件，当前版本不展示预览。</div>
          ) : null}
        </>
      ) : (
        <EmptyState title="等待导入产品素材" body="选择文件夹后，这里会显示图片缩略图、视频文件名、文件格式和来源位置。" />
      )}
      {previewFile ? <ImagePreviewDialog file={previewFile} onClose={() => setPreviewFile(null)} /> : null}
    </div>
  )
}

function ImageTile({ file, onPreview }: { file: AssetFile; onPreview: (file: AssetFile) => void }): ReactElement {
  const [hasError, setHasError] = useState(false)

  return (
    <article className="asset-tile">
      <div className="thumb-frame">
        {file.previewUrl && !hasError ? (
          <button aria-label={`查看大图：${file.name}`} className="image-preview-trigger" onClick={() => onPreview(file)} type="button">
            <img alt={file.name} onError={() => setHasError(true)} src={file.previewUrl} />
          </button>
        ) : (
          <div className="thumb-fallback">
            <Image size={24} />
            <span>{file.previewStatus === 'failed' ? '预览失败' : file.extension.toUpperCase()}</span>
          </div>
        )}
      </div>
      <div className="asset-info">
        <span className="asset-type">
          <Image size={14} />
          图片
        </span>
        <strong title={file.name}>{file.name}</strong>
        <div className="asset-meta">
          <span>格式：{file.extension.toUpperCase()}</span>
          <span>来源：{file.sourceLabel}</span>
          <span>大小：{formatSize(file.size)}</span>
        </div>
      </div>
    </article>
  )
}

function VideoTile({ file }: { file: AssetFile }): ReactElement {
  return (
    <article className="asset-tile video-tile">
      <div className="thumb-frame video-frame">
        <Video size={34} />
        <span>{file.extension.toUpperCase()} 视频</span>
      </div>
      <div className="asset-info">
        <span className="asset-type video-label">
          <Video size={14} />
          视频
        </span>
        <strong title={file.name}>{file.name}</strong>
        <div className="asset-meta">
          <span>格式：{file.extension.toUpperCase()}</span>
          <span>来源：{file.sourceLabel}</span>
          <span>大小：{formatSize(file.size)}</span>
        </div>
      </div>
    </article>
  )
}

function EmptyState({ body, title }: { body: string; title: string }): ReactElement {
  return (
    <div className="empty-state">
      <FileQuestion size={32} />
      <h4>{title}</h4>
      <p>{body}</p>
    </div>
  )
}

function PlaceholderStep({ step }: { step: Exclude<StepId, 1 | 2> }): ReactElement {
  const content = placeholderContent[step]
  const Icon = content.icon

  return (
    <section className="placeholder-wrap">
      <div className="card placeholder-card">
        <div className="placeholder-icon">
          <Icon size={30} />
        </div>
        <p className="section-kicker">步骤 {step}</p>
        <h2>{content.title}</h2>
        <p>{content.body}</p>
      </div>
    </section>
  )
}

export default App
