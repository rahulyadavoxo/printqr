import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { useI18n } from '../lib/i18n'
import { sendToEditor, sendToTool, ToolTarget } from '../lib/editHandoff'
import Icon from './Icon'
import ZoomPan from './ZoomPan'
import { isImageName } from './ImagePreview'

/** bw: a black & white file is shown in grey, as it prints */
export type ViewFile = { path: string; name: string; bw?: boolean }

const isPdf = (n: string) => /\.pdf$/i.test(n)
const editable = (n: string) => isImageName(n) || isPdf(n)

async function link(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('uploads').createSignedUrl(path, 3600)
  return data?.signedUrl || null
}

/** One slide: a picture, the pages of a PDF, or (Word etc.) a card with "Open in browser". */
function Slide({ f, zoom, onOther }: { f: ViewFile; zoom: boolean; onOther: (path: string) => void }) {
  const { t } = useI18n()
  const [url, setUrl] = useState<string | null>(null)
  const [pages, setPages] = useState<string[] | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let live = true
    void link(f.path).then(async (u) => {
      if (!live) return
      if (!u) return setErr(true)
      setUrl(u)
      if (!isPdf(f.name)) return
      try {
        const io = await import('../pages/editor/io')
        const blob = await (await fetch(u)).blob()
        const { key, sizes } = await io.openPdfSource(new File([blob], f.name, { type: 'application/pdf' }), 40)
        const out: string[] = []
        for (let i = 0; i < sizes.length && live; i++) {
          const c = await io.renderPdfPage(key, i, 1500)
          out.push(c.toDataURL('image/jpeg', 0.85))
          c.width = c.height = 1
          if (live) setPages([...out])
        }
        io.releasePdfSource(key)
      } catch {
        if (live) setErr(true)
      }
    })
    return () => { live = false }
  }, [f.path, f.name])

  if (err) return <div className="ov-other"><Icon name="file" size={40} /><b>{f.name}</b><span>{t('fileOpenFail')}</span></div>
  if (isImageName(f.name)) {
    if (!url) return <div className="ov-load" aria-hidden="true" />
    return zoom ? <ZoomPan src={url} alt={f.name} className="ov-zoom" /> : <img className="ov-img" src={url} alt={f.name} draggable={false} />
  }
  if (isPdf(f.name)) {
    if (!pages) return <div className="ov-load" aria-hidden="true" />
    return <div className="ov-pdf">{pages.map((p, i) => <img key={i} src={p} alt={`${f.name} ${i + 1}`} draggable={false} />)}</div>
  }
  return (
    <div className="ov-other">
      <Icon name="file" size={40} />
      <b>{f.name}</b>
      <button type="button" className="btn small" onClick={() => onOther(f.path)}><Icon name="open" size={16} /> {t('ovOpenBrowser')}</button>
    </div>
  )
}

/** Order files viewer: swipe / arrows through all files of an order; Edit opens the one in the middle in the Edit tab.
 *  With one file (tapping a picture on the card) it shows just that file, zoomable. */
export default function OrderViewer({ files, start = 0, canEdit, onClose, onOther }: {
  files: ViewFile[]; start?: number; canEdit: boolean; onClose: () => void; onOther: (path: string) => void
}) {
  const { t } = useI18n()
  const track = useRef<HTMLDivElement>(null)
  const [cur, setCur] = useState(start)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const single = files.length === 1

  const goTo = useCallback((i: number, smooth = true) => {
    const el = track.current
    if (!el) return
    const n = Math.max(0, Math.min(files.length - 1, i))
    el.scrollTo({ left: n * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' })
  }, [files.length])

  useEffect(() => { goTo(start, false) }, [goTo, start])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') goTo(cur + 1)
      else if (e.key === 'ArrowLeft') goTo(cur - 1)
    }
    window.addEventListener('keydown', k)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev }
  }, [onClose, goTo, cur])

  const onScroll = () => {
    const el = track.current
    if (el && el.clientWidth) setCur(Math.round(el.scrollLeft / el.clientWidth))
  }

  const f = files[Math.min(cur, files.length - 1)]
  type Dest = 'edit' | ToolTarget
  const [pickOpen, setPickOpen] = useState(false)
  async function edit(dest: Dest = 'edit') {
    setPickOpen(false)
    if (!f || busy) return
    setBusy(true)
    setErr('')
    try {
      const u = await link(f.path)
      if (!u) throw new Error('link')
      const blob = await (await fetch(u)).blob()
      const type = blob.type || (isPdf(f.name) ? 'application/pdf' : 'image/jpeg')
      onClose()
      const file = new File([blob], f.name, { type })
      if (dest === 'edit') sendToEditor(file)
      else sendToTool(file, dest)
    } catch {
      setErr(t('fileOpenFail'))
      setBusy(false)
    }
  }

  return createPortal(
    <div className="ov" role="dialog" aria-modal="true" aria-label={f?.name}>
      <div className="ov-top">
        <div className="ov-title">
          <b title={f?.name}>{f?.name}</b>
          {!single && <span>{cur + 1} / {files.length}</span>}
        </div>
        {canEdit && f && editable(f.name) && (
          <div className="ov-pick">
            <button type="button" className="ov-edit" disabled={busy} aria-haspopup="menu" aria-expanded={pickOpen} onClick={() => setPickOpen((v) => !v)}>
              <Icon name="editnav" size={16} /> {busy ? t('ovLoading') : t('ovEdit')}
            </button>
            {pickOpen && !busy && (
              <div className="ov-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => void edit('edit')}><Icon name="editnav" size={18} /> {t('ovToEditor')}</button>
                {isImageName(f.name) && <button type="button" role="menuitem" onClick={() => void edit('resizer')}><Icon name="resize" size={18} /> {t('rzTitle')}</button>}
                <button type="button" role="menuitem" onClick={() => void edit('micro')}><Icon name="micro" size={18} /> {t('mmTitle')}</button>
              </div>
            )}
          </div>
        )}
        <button type="button" className="ov-x" aria-label={t('close')} title={t('close')} onClick={onClose}><Icon name="x" size={22} /></button>
      </div>
      {err && <p className="ov-err">{err}</p>}
      <div className="ov-track" ref={track} onScroll={onScroll}>
        {files.map((x) => (
          <div className={`ov-slide${x.bw ? ' pv-bw' : ''}`} key={x.path}><Slide f={x} zoom={single} onOther={onOther} /></div>
        ))}
      </div>
      {!single && (
        <>
          <button type="button" className="ov-nav prev" disabled={cur <= 0} aria-label={t('ovPrev')} onClick={() => goTo(cur - 1)}><Icon name="chevL" size={26} /></button>
          <button type="button" className="ov-nav next" disabled={cur >= files.length - 1} aria-label={t('ovNext')} onClick={() => goTo(cur + 1)}><Icon name="chevR" size={26} /></button>
          <div className="ov-dots" aria-hidden="true">{files.map((x, i) => <i key={x.path} className={i === cur ? 'on' : ''} />)}</div>
        </>
      )}
    </div>,
    document.body
  )
}
