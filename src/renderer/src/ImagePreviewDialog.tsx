import { X } from 'lucide-react'
import type { ReactElement } from 'react'
import type { AssetFile } from '../../shared/types'

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }

  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function ImagePreviewDialog({ file, onClose }: { file: AssetFile; onClose: () => void }): ReactElement {
  const dimensions = file.dimensions ? `${file.dimensions.width} x ${file.dimensions.height}` : '未读取到'

  return (
    <div aria-modal="true" className="image-preview-backdrop" onClick={onClose} role="dialog">
      <div className="image-preview-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="image-preview-head">
          <div>
            <span>查看大图</span>
            <strong title={file.name}>{file.name}</strong>
          </div>
          <button aria-label="关闭大图预览" className="icon-button" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>

        <div className="image-preview-stage">
          {file.previewUrl ? (
            <img alt={file.name} src={file.previewUrl} />
          ) : (
            <div className="image-preview-empty">当前图片无法预览</div>
          )}
        </div>

        <dl className="image-preview-meta">
          <div>
            <dt>原文件名</dt>
            <dd>{file.name}</dd>
          </div>
          <div>
            <dt>原始来源位置</dt>
            <dd>{file.sourceLabel}</dd>
          </div>
          <div>
            <dt>原始相对路径</dt>
            <dd>{file.relativePath}</dd>
          </div>
          <div>
            <dt>图片格式</dt>
            <dd>{file.extension.toUpperCase()}</dd>
          </div>
          <div>
            <dt>图片尺寸</dt>
            <dd>{dimensions}</dd>
          </div>
          <div>
            <dt>文件大小</dt>
            <dd>{formatSize(file.size)}</dd>
          </div>
        </dl>
      </div>
    </div>
  )
}
