/**
 * Parchi (पर्ची): write notes once, and they flow across a grid of small two-sided chits on a sheet of paper. The back
 * of every chit is placed on the reverse sheet so it lands right behind its front after duplex printing. Works on
 * this device only: notes are kept in localStorage and can be saved as a .json file.
 */
import { CSSProperties, KeyboardEvent as RKeyboardEvent, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../../components/Icon'
import { Key, useI18n } from '../../lib/i18n'
import { download } from '../editor/io'
import {
  Box, Cut, DEFAULTS, FONT_CSS, FontId, Geo, Guide, Settings, backBox, cleanSettings, guides, makeGeo, mirrorsAcross, mmPx
} from './parchiLayout'
import { Face, Flow, MAX_SHEETS, flow, typeVars } from './parchiFlow'
import { rasterSheet } from './parchiRaster'
import { anyShrink, cleanHtml, markdownToHtml, shrinkBlocks, textOf, toBlocks } from './parchiText'

/* ------------------------------------------------------------------ saved parchis */

type Doc = { id: string; name: string; html: string; s: Settings; at: number }
type Store = { cur: string; docs: Doc[] }
const STORE_KEY = 'pq-parchi'
const NUM_MM = 2.2 // room kept at the bottom of a chit for its number

const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const blankDoc = (name: string): Doc => ({ id: newId(), name, html: '', s: { ...DEFAULTS, shrink: { ...DEFAULTS.shrink } }, at: Date.now() })

function loadStore(name: string): Store {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') as Store | null
    if (raw && Array.isArray(raw.docs) && raw.docs.length) {
      const docs = raw.docs.filter((d) => d && typeof d.id === 'string').map((d) => ({
        id: d.id, name: String(d.name || name).slice(0, 80), html: cleanHtml(String(d.html || '')), s: cleanSettings(d.s), at: Number(d.at) || Date.now()
      }))
      if (docs.length) return { cur: docs.some((d) => d.id === raw.cur) ? raw.cur : docs[0].id, docs }
    }
  } catch { /* fall through to a fresh one */ }
  const d = blankDoc(name)
  return { cur: d.id, docs: [d] }
}

/* ------------------------------------------------------------------ sample notes (shown on "Try a sample") */

const SAMPLE = `<h2>Thermodynamics</h2><ul><li><b>First law:</b> energy is neither created nor destroyed, ΔU = Q − W.</li><li><b>Second law:</b> heat flows from hot to cold by itself, and the entropy of an isolated system increases.</li><li>Efficiency of a Carnot engine = 1 − T2/T1 (temperatures in kelvin).</li></ul><h3>Gas laws</h3><ol><li>Boyle: PV = constant at fixed temperature.</li><li>Charles: V ∝ T at fixed pressure.</li><li>Ideal gas: PV = nRT, where R = 8.314 J/mol·K.</li></ol><p>Water (H2O) boils at 100 °C at 1 atm because its vapour pressure becomes equal to the outside pressure.</p><h2>Chemistry quick facts</h2><p>Avogadro number = 6.022 × 10^23 per mole. <mark>Very important for numericals.</mark></p><ul><li>CO2 is acidic, CaO is basic, Al2O3 is amphoteric.</li><li>pH = −log[H+]; for pure water at 25 °C the pH is 7.</li><li>Oxidation is loss of electrons and reduction is gain of electrons.</li></ul><h3>Organic</h3><p>Methane CH4, ethane C2H6, propane C3H8: the general formula of alkanes is CnH2n+2, and the number of isomers increases with the number of carbon atoms.</p><hr class="pc-cb"><h2>भारतीय संविधान</h2><ul><li><b>अनुच्छेद 14:</b> कानून के समक्ष समानता।</li><li><b>अनुच्छेद 21:</b> जीवन और व्यक्तिगत स्वतंत्रता का अधिकार।</li><li><b>अनुच्छेद 32:</b> संवैधानिक उपचारों का अधिकार, जिसे डॉ. अंबेडकर ने संविधान का हृदय और आत्मा कहा।</li></ul><p>संविधान 26 नवंबर 1949 को अपनाया गया और 26 जनवरी 1950 को लागू हुआ।</p><h3>Maths</h3><p>(a + b)^2 = a^2 + 2ab + b^2 and (a − b)^2 = a^2 − 2ab + b^2. The sum of the first n natural numbers is n(n + 1)/2, and the sum of their squares is n(n + 1)(2n + 1)/6.</p><p>Area of a circle = πr^2, circumference = 2πr. Volume of a sphere = 4/3 πr^3, surface area = 4πr^2.</p>`

/* ------------------------------------------------------------------ small UI parts */

function Toggle({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="pc-tgw">
      <label className="qp-tg">
        <span>{label}</span>
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
        <i aria-hidden="true" />
      </label>
      {hint && <small className="pc-hint">{hint}</small>}
    </div>
  )
}

function Range({ label, value, min, max, step = 1, set, show }: { label: string; value: number; min: number; max: number; step?: number; set: (v: number) => void; show: string }) {
  return (
    <label className="field mm-range">
      <span>{label} <b>{show}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} />
    </label>
  )
}

function Num({ label, value, min, max, step = 1, set, unit }: { label: string; value: number; min: number; max: number; step?: number; set: (v: number) => void; unit: string }) {
  const [txt, setTxt] = useState(String(value))
  useEffect(() => { setTxt(String(value)) }, [value])
  return (
    <label className="field pc-num">
      <span>{label}</span>
      <span className="pc-num-in">
        <input type="number" inputMode="decimal" min={min} max={max} step={step} value={txt}
          onChange={(e) => { setTxt(e.target.value); const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v) && v >= min && v <= max) set(v) }}
          onBlur={() => setTxt(String(value))} />
        <small>{unit}</small>
      </span>
    </label>
  )
}

function Seg<T extends string | number | boolean>({ val, opts, set, label }: { val: T; opts: { v: T; l: string }[]; set: (v: T) => void; label: string }) {
  return (
    <div className="seg pc-seg" role="radiogroup" aria-label={label}>
      {opts.map((x) => (
        <button key={String(x.v)} type="button" role="radio" aria-checked={val === x.v} className={val === x.v ? 'on' : ''} onClick={() => set(x.v)}>{x.l}</button>
      ))}
    </div>
  )
}

function Sec({ title, children, open = false }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="pc-sec" open={open}>
      <summary>{title}<Icon name="chevr" size={16} className="pc-sec-chev" /></summary>
      <div className="pc-sec-body">{children}</div>
    </details>
  )
}

/* ------------------------------------------------------------------ sheets */

const SCISSORS = 'M-0.55,-0.75a0.5,0.5 0 1,0 -1,0a0.5,0.5 0 1,0 1,0M-0.55,0.75a0.5,0.5 0 1,0 -1,0a0.5,0.5 0 1,0 1,0M-0.62,-0.5L1.7,0.75M-0.62,0.5L1.7,-0.75'

function GuidesSvg({ list, W, H, ink }: { list: Guide[]; W: number; H: number; ink: boolean }) {
  if (!list.length) return null
  const col = ink ? '#b3b3b3' : '#8a8a8a'
  return (
    <svg className="pc-guides" viewBox={`0 0 ${W} ${H}`} width={`${W}mm`} height={`${H}mm`} aria-hidden="true">
      {list.map((g, i) => g.k === 'line'
        ? <line key={i} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} stroke={col} strokeWidth={0.18} strokeDasharray={g.dash ? '1.4 1' : undefined} />
        : <path key={i} d={SCISSORS} transform={`translate(${g.x} ${g.y}) rotate(${g.rot})`} fill="none" stroke={col} strokeWidth={0.22} />)}
    </svg>
  )
}

/** Draws the same guides onto a canvas (PDF export), `dpi` px per inch. */
function drawGuides(g: CanvasRenderingContext2D, list: Guide[], dpi: number, ink: boolean) {
  const k = dpi / 25.4
  g.save()
  g.strokeStyle = ink ? '#b3b3b3' : '#8a8a8a'
  for (const x of list) {
    if (x.k === 'line') {
      g.lineWidth = 0.18 * k
      g.setLineDash(x.dash ? [1.4 * k, 1 * k] : [])
      g.beginPath(); g.moveTo(x.x1 * k, x.y1 * k); g.lineTo(x.x2 * k, x.y2 * k); g.stroke()
    } else {
      g.save()
      g.setLineDash([])
      g.translate(x.x * k, x.y * k); g.rotate((x.rot * Math.PI) / 180); g.scale(k, k)
      g.lineWidth = 0.22
      g.stroke(new Path2D(SCISSORS))
      g.restore()
    }
  }
  g.restore()
}

type SheetProps = {
  s: Settings; geo: Geo; sheet: number; side: 'f' | 'b'; faces: Map<string, Face>; label: (cell: number, side: 'f' | 'b') => string
  through?: boolean; overT: string
}

/** Chit boxes of one side as printed (backs mirrored; the 180° turn is applied to the whole layer). */
function boxesFor(s: Settings, geo: Geo, side: 'f' | 'b'): Box[] {
  if (side === 'f') return geo.cells
  const noRot = { ...s, rot: false }
  return geo.cells.map((b) => backBox(b, noRot, geo.W, geo.H))
}

function Layer({ s, geo, sheet, side, faces, label, overT, rot }: Omit<SheetProps, 'through'> & { rot: boolean }) {
  const boxes = boxesFor(s, geo, side)
  const pad = `${s.pad}mm`
  return (
    <div className={`pc-layer${rot ? ' pc-rot' : ''}`}>
      {boxes.map((b, cell) => {
        const f = faces.get(`${sheet}${side}${cell}`)
        const cls = `pc-chit${f ? '' : ' pc-empty'}${f?.over ? ' pc-over' : ''}${!f && s.outline ? ' pc-ol' : ''}`
        return (
          <div key={cell} className={cls} style={{ left: `${b.x}mm`, top: `${b.y}mm`, width: `${b.w}mm`, height: `${b.h}mm`, padding: pad }}>
            {f && <div className="pc-in" lang="en" style={{ width: `${geo.iw}mm` }} dangerouslySetInnerHTML={{ __html: f.html }} />}
            {s.nums && (f || s.outline) && <span className="pc-no" style={{ right: pad, bottom: `${Math.max(0.6, s.pad * 0.5)}mm` }}>{label(cell, side)}</span>}
            {f?.over && <span className="pc-warn pc-scr" title={overT}>!</span>}
          </div>
        )
      })}
      <GuidesSvg list={guides(s.cut, boxes, geo.W, geo.H, s.margin)} W={geo.W} H={geo.H} ink={s.ink} />
    </div>
  )
}

function Sheet(p: SheetProps) {
  const { s, geo, sheet, side, through } = p
  const vars = typeVars(p.s) as CSSProperties
  return (
    <div className={`pc-sheet${s.ink ? ' pc-ink' : ''}`} data-k={`${sheet}${side}`} style={{ ...vars, width: `${geo.W}mm`, height: `${geo.H}mm` }}>
      {through && side === 'f' && (
        <div className="pc-thru pc-scr" style={{ transform: mirrorsAcross(s) ? 'scaleX(-1)' : 'scaleY(-1)' }}>
          <Layer {...p} side="b" rot={false} />
        </div>
      )}
      <Layer {...p} rot={side === 'b' && s.rot} />
    </div>
  )
}

/** A sheet shown scaled down to the width it gets on screen. */
function Scaled({ W, H, width, children, cap }: { W: number; H: number; width: number; children: ReactNode; cap: string }) {
  const k = Math.min(1.6, Math.max(0.1, width / mmPx(W)))
  return (
    <figure className="pc-fig">
      <div className="pc-scale" style={{ width: mmPx(W) * k, height: mmPx(H) * k }}>
        <div style={{ transform: `scale(${k})`, transformOrigin: '0 0', width: `${W}mm`, height: `${H}mm` }}>{children}</div>
      </div>
      <figcaption>{cap}</figcaption>
    </figure>
  )
}

/* ------------------------------------------------------------------ print and PDF */

async function printSheets(els: HTMLElement[], W: number, H: number, title: string) {
  document.querySelector('.pc-print')?.remove()
  document.getElementById('pc-page')?.remove()
  const box = document.createElement('div')
  box.className = 'pc-print'
  for (const e of els) {
    const c = e.cloneNode(true) as HTMLElement
    c.querySelectorAll('.pc-scr').forEach((x) => x.remove())
    box.appendChild(c)
  }
  document.body.appendChild(box)
  // the paper size the sheets were made for, no margins: the printer must print at 100%
  const st = document.createElement('style')
  st.id = 'pc-page'
  st.textContent = `@page { size: ${W}mm ${H}mm; margin: 0; } @media print { .pc-print .pc-sheet { height: ${H - 0.3}mm !important; } }`
  document.head.appendChild(st)
  try { await document.fonts.ready } catch { /* print anyway */ }
  document.body.classList.add('pc-printing')
  const old = document.title
  document.title = title
  const done = () => {
    document.body.classList.remove('pc-printing')
    document.title = old
    box.remove()
    st.remove()
    window.removeEventListener('afterprint', done)
  }
  window.addEventListener('afterprint', done)
  window.print()
  // Android's bridge returns at once; keep the sheets around long enough for the print job to read them.
  setTimeout(() => { if (document.body.classList.contains('pc-printing')) done() }, 60000)
}

const PDF_DPI = 300

/* ------------------------------------------------------------------ editor */

const HL = '#ffe14d'
type Cmd = 'h1' | 'h2' | 'h3' | 'b' | 'i' | 'u' | 'hl' | 'ul' | 'ol' | 'hr' | 'chit' | 'sheet' | 'clear'

function runCmd(c: Cmd) {
  const ex = (a: string, v?: string) => document.execCommand(a, false, v)
  switch (c) {
    case 'h1': case 'h2': case 'h3': {
      const curB = String(document.queryCommandValue('formatBlock') || '').toLowerCase().replace(/[<>]/g, '')
      ex('formatBlock', curB === c ? 'p' : c)
      break
    }
    case 'b': ex('bold'); break
    case 'i': ex('italic'); break
    case 'u': ex('underline'); break
    case 'hl': {
      ex('styleWithCSS', 'true')
      const v = String(document.queryCommandValue('backColor') || '').replace(/\s/g, '')
      ex('hiliteColor', v === 'rgb(255,225,77)' ? 'transparent' : HL)
      ex('styleWithCSS', 'false')
      break
    }
    case 'ul': ex('insertUnorderedList'); break
    case 'ol': ex('insertOrderedList'); break
    case 'hr': ex('insertHTML', '<hr><p><br></p>'); break
    case 'chit': ex('insertHTML', '<hr class="pc-cb"><p><br></p>'); break
    case 'sheet': ex('insertHTML', '<hr class="pc-sb"><p><br></p>'); break
    case 'clear': {
      ex('removeFormat')
      ex('styleWithCSS', 'true'); ex('hiliteColor', 'transparent'); ex('styleWithCSS', 'false')
      const curB = String(document.queryCommandValue('formatBlock') || '').toLowerCase()
      if (/h[1-6]/.test(curB)) ex('formatBlock', 'p')
      break
    }
  }
}

function Editor({ docId, html, onHtml, t }: { docId: string; html: string; onHtml: (h: string) => void; t: (k: Key, v?: Record<string, string | number>) => string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState('3')
  // load the parchi's notes when another one is opened (the editor is not re-rendered while typing)
  useLayoutEffect(() => {
    if (ref.current) ref.current.innerHTML = html
    try { document.execCommand('defaultParagraphSeparator', false, 'p') } catch { /* old browsers */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId])
  const changed = () => { if (ref.current) onHtml(ref.current.innerHTML) }
  const cmd = (c: Cmd) => { ref.current?.focus(); runCmd(c); changed() }
  const onKey = (e: RKeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key === 'Enter') { e.preventDefault(); cmd(e.shiftKey ? 'sheet' : 'chit') }
    else if (mod && e.shiftKey && (e.key === 'h' || e.key === 'H')) { e.preventDefault(); cmd('hl') }
  }
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault()
    const h = e.clipboardData.getData('text/html')
    const tx = e.clipboardData.getData('text/plain')
    const mdLike = /^\s*(#{1,3}\s|[-*•]\s|\d+[.)]\s)|\*\*[^*]+\*\*|==[^=]+==/m.test(tx)
    const richHtml = !!h && /<(b|strong|em|i|u|h[1-6]|li|mark)\b/i.test(h)
    const clean = h && (richHtml || !mdLike) ? cleanHtml(h) : markdownToHtml(tx)
    if (clean) document.execCommand('insertHTML', false, clean)
    else if (tx) document.execCommand('insertText', false, tx)
    changed()
  }
  const B = ({ c, label, children, cls = '' }: { c: Cmd; label: string; children: ReactNode; cls?: string }) => (
    <button type="button" className={`pc-tb ${cls}`} title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={() => cmd(c)}>{children}</button>
  )
  return (
    <div className="pc-edw">
      <div className="pc-tools" role="toolbar" aria-label={t('pcToolbar')}>
        <B c="h1" label={t('pcH1')}>H1</B>
        <B c="h2" label={t('pcH2')}>H2</B>
        <B c="h3" label={t('pcH3')}>H3</B>
        <span className="pc-tsep" />
        <B c="b" label={t('pcBold')} cls="pc-tb-b">B</B>
        <B c="i" label={t('pcItalic')} cls="pc-tb-i">I</B>
        <B c="u" label={t('pcUnder')} cls="pc-tb-u">U</B>
        <B c="hl" label={t('pcHl')}><Icon name="highlighter" size={17} /></B>
        <select className="pc-size" aria-label={t('pcSize')} title={t('pcSize')} value={size}
          onMouseDown={() => { /* keep the selection: select steals focus only after choosing */ }}
          onChange={(e) => { const v = e.target.value; setSize(v); ref.current?.focus(); document.execCommand('fontSize', false, v); changed(); setSize('3') }}>
          <option value="2">{t('pcSzS')}</option>
          <option value="3">{t('pcSzN')}</option>
          <option value="5">{t('pcSzL')}</option>
          <option value="6">{t('pcSzX')}</option>
        </select>
        <span className="pc-tsep" />
        <B c="ul" label={t('pcBullets')}><span className="pc-glyph">•≡</span></B>
        <B c="ol" label={t('pcNumbers')}><span className="pc-glyph">1≡</span></B>
        <B c="hr" label={t('pcDivider')}><span className="pc-glyph">―</span></B>
        <span className="pc-tsep" />
        <B c="chit" label={t('pcNewChit')} cls="pc-tb-wide"><Icon name="plus" size={15} />{t('pcChitShort')}</B>
        <B c="sheet" label={t('pcNewSheet')} cls="pc-tb-wide"><Icon name="file" size={15} />{t('pcSheetShort')}</B>
        <B c="clear" label={t('pcClear')}><Icon name="erase" size={17} /></B>
      </div>
      <div
        ref={ref}
        className="pc-ed"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={t('pcEditor')}
        data-ph={t('pcEditorPh')}
        spellCheck
        onInput={changed}
        onKeyDown={onKey}
        onPaste={onPaste}
        onBlur={changed}
        style={{ ['--pc-cb-l' as string]: `"${t('pcBreakChit')}"`, ['--pc-sb-l' as string]: `"${t('pcBreakSheet')}"` } as CSSProperties}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ study cards */

type Card = { no: number; front?: Face; back?: Face }

function Study({ cards, s, geo, onClose, t }: { cards: Card[]; s: Settings; geo: Geo; onClose: () => void; t: (k: Key, v?: Record<string, string | number>) => string }) {
  const [i, setI] = useState(0)
  const [flip, setFlip] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(320)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const go = useCallback((d: number) => { setFlip(false); setI((x) => Math.max(0, Math.min(cards.length - 1, x + d))) }, [cards.length])
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setFlip((f) => !f) }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); go(1) }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); go(-1) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [go, onClose])
  const c = cards[i]
  // the chit at its printed size, enlarged to fit the card
  const maxH = Math.max(200, window.innerHeight - 260)
  const k = Math.min(w / mmPx(geo.cw), maxH / mmPx(geo.ch))
  const face = (f: Face | undefined, back: boolean) => (
    <div className={`pc-card-face${back ? ' back' : ''}`} style={{ width: mmPx(geo.cw) * k, height: mmPx(geo.ch) * k }}>
      <div className="pc-card-paper" style={{ ...(typeVars(s) as CSSProperties), width: `${geo.cw}mm`, height: `${geo.ch}mm`, padding: `${s.pad}mm`, transform: `scale(${k})` }}>
        {f ? <div className="pc-in" lang="en" style={{ width: `${geo.iw}mm` }} dangerouslySetInnerHTML={{ __html: f.html }} /> : <p className="pc-card-none">{t('pcStudyNoBack')}</p>}
      </div>
      <span className="pc-card-tag">{c.no}{s.sides === 2 ? (back ? 'B' : 'F') : ''}</span>
    </div>
  )
  return createPortal(
    <div className="pc-study" role="dialog" aria-modal="true" aria-label={t('pcStudy')}>
      <div className="pc-study-top">
        <strong>{t('pcStudy')}</strong>
        <span className="muted">{cards.length ? t('pcStudyOf', { i: i + 1, n: cards.length }) : ''}</span>
        <button type="button" className="icon-btn pc-x" aria-label={t('pcClose')} onClick={onClose}><Icon name="x" size={20} /></button>
      </div>
      <div className="pc-study-body" ref={box}>
        {!cards.length ? <p className="muted">{t('pcStudyEmpty')}</p> : (
          <button type="button" className={`pc-card${flip ? ' flipped' : ''}`} onClick={() => setFlip((f) => !f)} aria-label={t('pcStudyFlip')}>
            <span className="pc-card-in">
              {face(c.front, false)}
              {face(s.sides === 2 ? c.back : undefined, true)}
            </span>
          </button>
        )}
      </div>
      <div className="pc-study-nav">
        <button type="button" className="btn" disabled={i === 0} onClick={() => go(-1)}><Icon name="chevl" size={18} /> {t('pcPrev')}</button>
        <button type="button" className="btn primary" disabled={!cards.length} onClick={() => setFlip((f) => !f)}>{t('pcFlipCard')}</button>
        <button type="button" className="btn" disabled={i >= cards.length - 1} onClick={() => go(1)}>{t('pcNext')} <Icon name="chevr" size={18} /></button>
      </div>
      <p className="pc-hint pc-study-hint">{t('pcStudyHint')}</p>
    </div>,
    document.body
  )
}

/* ------------------------------------------------------------------ Parchi */

type Res = { flow: Flow; base: Flow | null; chars: [number, number] }
type Tab = 'write' | 'sheet' | 'set'

export default function Parchi({ onBack }: { onBack: () => void }) {
  const { t } = useI18n()
  const [store, setStore] = useState<Store>(() => loadStore(t('pcUntitled')))
  const doc = store.docs.find((d) => d.id === store.cur) || store.docs[0]
  const s = doc.s
  const [tab, setTab] = useState<Tab>('write')
  const [res, setRes] = useState<Res | null>(null)
  const [fontTick, setFontTick] = useState(0)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState(true)
  const [study, setStudy] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [edRev, setEdRev] = useState(0)
  const [pw, setPw] = useState(360)
  const stage = useRef<HTMLDivElement>(null)
  const sheetsRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const importer = useRef<HTMLInputElement>(null)

  const upDoc = useCallback((p: Partial<Doc>) => {
    setSaved(false)
    setStore((st) => ({ ...st, docs: st.docs.map((d) => (d.id === st.cur ? { ...d, ...p, at: Date.now() } : d)) }))
  }, [])
  const up = (p: Partial<Settings>) => upDoc({ s: { ...s, ...p } })
  const upShrink = (p: Partial<Settings['shrink']>) => upDoc({ s: { ...s, shrink: { ...s.shrink, ...p } } })

  // autosave on this device
  useEffect(() => {
    const id = setTimeout(() => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); setSaved(true) } catch { setErr(t('pcSaveFail')) }
    }, 500)
    return () => clearTimeout(id)
  }, [store, t])

  // webfonts for the typefaces; lay out again when they arrive
  useEffect(() => {
    if (!document.getElementById('pc-fonts')) {
      const l = document.createElement('link')
      l.id = 'pc-fonts'; l.rel = 'stylesheet'; l.href = FONT_CSS
      document.head.appendChild(l)
    }
    const bump = () => setFontTick((x) => x + 1)
    document.fonts?.addEventListener?.('loadingdone', bump)
    void document.fonts?.ready.then(bump)
    return () => document.fonts?.removeEventListener?.('loadingdone', bump)
  }, [])

  // hidden measuring box
  useEffect(() => {
    const h = document.createElement('div')
    h.className = 'pc-in pc-measure'
    h.setAttribute('aria-hidden', 'true')
    document.body.appendChild(h)
    hostRef.current = h
    return () => { h.remove(); hostRef.current = null }
  }, [])

  const geo = useMemo(() => makeGeo(s, s.nums ? NUM_MM : 0), [s])

  useEffect(() => {
    const id = setTimeout(() => {
      const host = hostRef.current
      if (!host) return
      const body = new DOMParser().parseFromString(`<body>${doc.html}</body>`, 'text/html').body
      const blocks = toBlocks(body)
      const on = anyShrink(s.shrink)
      const sb = on ? shrinkBlocks(blocks, s.shrink) : blocks
      const f = flow(sb, s, geo, host)
      const base = on ? flow(blocks, s, geo, host) : null
      const len = (bs: typeof blocks) => bs.reduce((a, b) => a + textOf(b.html).length, 0)
      setRes({ flow: f, base, chars: [len(blocks), on ? len(sb) : 0] })
    }, 160)
    return () => clearTimeout(id)
  }, [doc.html, s, geo, fontTick])

  // width the sheets get on screen
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setPw(Math.max(200, el.clientWidth - 24)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = geo.cells.length
  const flowR = res?.flow
  const faces = useMemo(() => {
    const m = new Map<string, Face>()
    flowR?.faces.forEach((f) => m.set(`${f.sheet}${f.side}${f.cell}`, f))
    return m
  }, [flowR])
  const sheets = flowR?.sheets || 0
  const labelFor = (sheet: number) => (cell: number, side: 'f' | 'b') => `${sheet * n + cell + 1}${s.sides === 2 ? (side === 'f' ? 'F' : 'B') : ''}`

  const stats = useMemo(() => {
    const list = flowR?.faces || []
    const words = list.reduce((a, f) => a + f.words, 0)
    const fill = list.length ? list.reduce((a, f) => a + Math.min(1, f.fill), 0) / list.length : 0
    return { used: list.length, words: list.length ? Math.round(words / list.length) : 0, fill: Math.round(fill * 100), over: list.filter((f) => f.over).length }
  }, [flowR])

  const cards = useMemo<Card[]>(() => {
    const m = new Map<number, Card>()
    flowR?.faces.forEach((f) => {
      const no = f.sheet * n + f.cell + 1
      const c = m.get(no) || { no }
      if (f.side === 'f') c.front = f; else c.back = f
      m.set(no, c)
    })
    return [...m.values()].sort((a, b) => a.no - b.no)
  }, [flowR, n])

  /** Which sheet sides go to the printer, in order. */
  const outList = (): { sheet: number; side: 'f' | 'b' }[] => {
    const out: { sheet: number; side: 'f' | 'b' }[] = []
    for (let i = 0; i < sheets; i++) {
      if (s.sides === 1 || s.printSides !== 'backs') out.push({ sheet: i, side: 'f' })
      if (s.sides === 2 && s.printSides !== 'fronts') out.push({ sheet: i, side: 'b' })
    }
    return out
  }

  const sheetEls = () => {
    const root = sheetsRef.current
    if (!root) return []
    return outList().map((o) => root.querySelector<HTMLElement>(`.pc-sheet[data-k="${o.sheet}${o.side}"]`)).filter((x): x is HTMLElement => !!x)
  }

  const print = async () => {
    if (!sheets || busy) return
    setErr('')
    try { await printSheets(sheetEls(), geo.W, geo.H, doc.name || t('pcTitle')) } catch { setErr(t('pcFail')) }
  }

  const makePdf = async () => {
    if (!sheets || busy) return
    setErr('')
    const els = sheetEls()
    const list = outList()
    const off = document.createElement('div')
    off.className = 'pc-off'
    document.body.appendChild(off)
    try {
      const { PDFDocument } = await import('pdf-lib')
      try { await document.fonts.ready } catch { /* go on */ }
      const pdf = await PDFDocument.create()
      const Wpt = (geo.W / 25.4) * 72, Hpt = (geo.H / 25.4) * 72
      for (let i = 0; i < els.length; i++) {
        setBusy(t('pcMaking', { i: i + 1, n: els.length }))
        await new Promise((r) => setTimeout(r, 0))
        const c = els[i].cloneNode(true) as HTMLElement
        c.querySelectorAll('.pc-scr, .pc-guides').forEach((x) => x.remove())
        const rot = !!c.querySelector('.pc-rot')
        c.querySelectorAll('.pc-rot').forEach((x) => x.classList.remove('pc-rot'))
        off.innerHTML = ''
        off.appendChild(c)
        const canvas = rasterSheet(c, PDF_DPI)
        const g = canvas.getContext('2d')!
        const side = list[i].side
        drawGuides(g, guides(s.cut, boxesFor(s, geo, side), geo.W, geo.H, s.margin), canvas.width / (geo.W / 25.4), s.ink)
        let outC = canvas
        if (rot) {
          outC = document.createElement('canvas')
          outC.width = canvas.width; outC.height = canvas.height
          const r = outC.getContext('2d')!
          r.translate(outC.width, outC.height); r.rotate(Math.PI); r.drawImage(canvas, 0, 0)
          canvas.width = canvas.height = 0
        }
        const blob = await new Promise<Blob>((ok, bad) => outC.toBlob((b) => (b ? ok(b) : bad(new Error('encode'))), 'image/png'))
        outC.width = outC.height = 0
        const img = await pdf.embedPng(new Uint8Array(await blob.arrayBuffer()))
        pdf.addPage([Wpt, Hpt]).drawImage(img, { x: 0, y: 0, width: Wpt, height: Hpt })
      }
      const bytes = await pdf.save()
      const safe = (doc.name || 'parchi').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'parchi'
      download(new Blob([bytes], { type: 'application/pdf' }), `${safe}.pdf`)
    } catch { setErr(t('pcFail')) } finally { off.remove(); setBusy('') }
  }

  /* --- parchi list --- */
  const loadSample = () => { upDoc({ html: SAMPLE }); setEdRev((r) => r + 1); setTab('sheet') }
  const newDoc = () => {
    const d = blankDoc(t('pcUntitled'))
    // a new parchi keeps the paper and type settings of the one open now
    d.s = { ...s, shrink: { ...s.shrink } }
    setStore((st) => ({ cur: d.id, docs: [d, ...st.docs] }))
    setTab('write')
  }
  const delDoc = () => {
    if (!window.confirm(t('pcDeleteAsk', { name: doc.name }))) return
    setStore((st) => {
      const docs = st.docs.filter((d) => d.id !== st.cur)
      if (!docs.length) { const d = blankDoc(t('pcUntitled')); return { cur: d.id, docs: [d] } }
      return { cur: docs[0].id, docs }
    })
  }
  const exportDoc = () => {
    const data = { app: 'printqr-parchi', v: 1, name: doc.name, html: doc.html, settings: doc.s }
    const safe = (doc.name || 'parchi').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'parchi'
    download(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `${safe}.parchi.json`)
  }
  const importDoc = async (f: File | undefined) => {
    if (!f) return
    setErr('')
    try {
      if (f.size > 4e6) throw new Error('big')
      const j = JSON.parse(await f.text()) as { name?: string; html?: string; settings?: unknown; s?: unknown }
      if (typeof j.html !== 'string') throw new Error('shape')
      const d: Doc = { id: newId(), name: String(j.name || f.name.replace(/\.json$/i, '').replace(/\.parchi$/i, '')).slice(0, 80), html: cleanHtml(j.html), s: cleanSettings(j.settings ?? j.s), at: Date.now() }
      setStore((st) => ({ cur: d.id, docs: [d, ...st.docs] }))
    } catch { setErr(t('pcImportFail')) }
  }

  const mm = (v: number) => t('mmMmVal', { v })
  const geoErr: Record<Exclude<Geo['err'], ''>, Key> = { margins: 'pcErrMargins', cells: 'pcErrCells', padW: 'pcErrPadW', padH: 'pcErrPadH' }
  const fonts: { v: FontId; l: string }[] = [
    { v: 'sans', l: t('pcFSans') }, { v: 'serif', l: t('pcFSerif') }, { v: 'mono', l: t('pcFMono') },
    { v: 'narrow', l: t('pcFNarrow') }, { v: 'hand', l: t('pcFHand') }, { v: 'deva', l: t('pcFDeva') }
  ]
  const cuts: { v: Cut; l: string }[] = [
    { v: 'none', l: t('pcCutNone') }, { v: 'solid', l: t('pcCutSolid') }, { v: 'dashed', l: t('pcCutDashed') },
    { v: 'scissors', l: t('pcCutScissors') }, { v: 'ticks', l: t('pcCutTicks') }
  ]
  const hasText = !!textOf(doc.html).trim()
  const saving = res && res.base ? { pct: res.chars[0] ? Math.round((1 - res.chars[1] / res.chars[0]) * 100) : 0, before: res.base.faces.length, after: res.flow.faces.length, sb: res.base.sheets, sa: res.flow.sheets } : null

  /* --- panes --- */
  const writePane = (
    <div className="card pc-pane pc-write">
      <div className="pc-docbar">
        {renaming ? (
          <input className="pc-name" autoFocus value={doc.name} maxLength={80} aria-label={t('pcName')}
            onChange={(e) => upDoc({ name: e.target.value })} onBlur={() => setRenaming(false)} onKeyDown={(e) => { if (e.key === 'Enter') setRenaming(false) }} />
        ) : (
          <select className="pc-pick" aria-label={t('pcSwitch')} value={doc.id} onChange={(e) => setStore((st) => ({ ...st, cur: e.target.value }))}>
            {store.docs.map((d) => <option key={d.id} value={d.id}>{d.name || t('pcUntitled')}</option>)}
          </select>
        )}
        <button type="button" className="icon-btn pc-ib" title={t('pcRename')} aria-label={t('pcRename')} onClick={() => setRenaming((r) => !r)}><Icon name="edit" size={17} /></button>
        <button type="button" className="icon-btn pc-ib" title={t('pcNew')} aria-label={t('pcNew')} onClick={newDoc}><Icon name="plus" size={18} /></button>
        <details className="pc-more">
          <summary className="icon-btn pc-ib" title={t('pcMore')} aria-label={t('pcMore')}><Icon name="more" size={18} /></summary>
          <div className="pc-menu">
            <button type="button" onClick={(e) => { exportDoc(); (e.currentTarget.closest('details') as HTMLDetailsElement).open = false }}><Icon name="download" size={16} /> {t('pcExport')}</button>
            <button type="button" onClick={(e) => { importer.current?.click(); (e.currentTarget.closest('details') as HTMLDetailsElement).open = false }}><Icon name="upload" size={16} /> {t('pcImport')}</button>
            <button type="button" onClick={(e) => { loadSample(); (e.currentTarget.closest('details') as HTMLDetailsElement).open = false }}><Icon name="note" size={16} /> {t('pcSample')}</button>
            <button type="button" className="pc-danger" onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; delDoc() }}><Icon name="trash" size={16} /> {t('pcDelete')}</button>
          </div>
        </details>
      </div>
      <Editor key={`${doc.id}:${edRev}`} docId={`${doc.id}:${edRev}`} html={doc.html} onHtml={(h) => { if (h !== doc.html) upDoc({ html: h }) }} t={t} />
      <div className="pc-foot">
        <small className="muted">{saved ? t('pcSaved') : t('pcSaving')}</small>
        <small className="muted pc-kbd">{t('pcKeys')}</small>
      </div>
    </div>
  )

  const statLine = (
    <div className="pc-stats" role="status">
      <span><b>{n}</b>{t('pcStatPer')}</span>
      <span><b>{sheets}</b>{t('pcStatSheets')}</span>
      <span><b>{stats.words}</b>{t('pcStatWords')}</span>
      <span><b>{stats.fill}%</b>{t('pcStatFull')}</span>
    </div>
  )

  const sheetPane = (
    <div className="pc-pane pc-sheetpane" ref={stage}>
      {statLine}
      <div className="pc-acts">
        <button type="button" className="btn primary" disabled={!sheets || !!busy} onClick={() => void print()}><Icon name="printer" size={18} /> {t('pcPrint')}</button>
        <button type="button" className="btn" disabled={!sheets || !!busy} onClick={() => void makePdf()}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="download" size={18} />} {t('pcPdf')}
        </button>
        <button type="button" className="btn" disabled={!cards.length} onClick={() => setStudy(true)}><Icon name="eye" size={18} /> {t('pcStudy')}</button>
      </div>
      <p className="pc-note"><Icon name="info" size={15} /> {t('pcScaleNote')}</p>
      {busy && <p className="muted pc-busy">{busy}</p>}
      {err && <p className="ed-warn" role="alert">{err}</p>}
      {geo.err && <p className="ed-warn" role="alert">{t(geoErr[geo.err])}</p>}
      {stats.over > 0 && <p className="ed-warn pc-overmsg" role="alert">{t('pcOverMsg', { n: stats.over })}</p>}
      {flowR?.capped && <p className="ed-warn" role="alert">{t('pcCapped', { n: MAX_SHEETS })}</p>}
      {saving && (
        <p className="pc-saving"><Icon name="magic" size={16} /> {t('pcShrinkSaved', { p: saving.pct, a: saving.before, b: saving.after })}</p>
      )}
      <div className="pc-sheets" ref={sheetsRef}>
        {sheets ? Array.from({ length: sheets }, (_, i) => (
          <div className={`pc-pair${s.sides === 2 ? ' two' : ''}`} key={i}>
            <Scaled W={geo.W} H={geo.H} width={s.sides === 2 && pw > 560 ? (pw - 16) / 2 : pw} cap={s.sides === 2 ? t('pcCapFront', { i: i + 1 }) : t('pcCapSheet', { i: i + 1 })}>
              <Sheet s={s} geo={geo} sheet={i} side="f" faces={faces} label={labelFor(i)} through={s.through && s.sides === 2} overT={t('pcOverChit')} />
            </Scaled>
            {s.sides === 2 && (
              <Scaled W={geo.W} H={geo.H} width={pw > 560 ? (pw - 16) / 2 : pw} cap={t(s.rot ? 'pcCapBackRot' : 'pcCapBack', { i: i + 1 })}>
                <Sheet s={s} geo={geo} sheet={i} side="b" faces={faces} label={labelFor(i)} overT={t('pcOverChit')} />
              </Scaled>
            )}
          </div>
        )) : (
          <div className="pc-empty-stage">
            <Icon name="parchi" size={34} />
            <p>{t('pcEmpty')}</p>
            {!hasText && <button type="button" className="btn small" onClick={loadSample}>{t('pcSample')}</button>}
          </div>
        )}
      </div>
    </div>
  )

  const setPane = (
    <div className="card pc-pane pc-set">
      <Sec title={t('pcSecPaper')} open>
        <h4>{t('pcPaper')}</h4>
        <Seg val={s.paper} opts={[{ v: 'a4', l: 'A4' }, { v: 'letter', l: 'Letter' }, { v: 'legal', l: 'Legal' }, { v: 'custom', l: t('pcCustom') }]} set={(v) => up({ paper: v })} label={t('pcPaper')} />
        {s.paper === 'custom' && (
          <div className="pc-2">
            <Num label={t('pcWidth')} value={s.pw} min={50} max={600} step={0.5} unit="mm" set={(v) => up({ pw: v })} />
            <Num label={t('pcHeight')} value={s.ph} min={50} max={900} step={0.5} unit="mm" set={(v) => up({ ph: v })} />
          </div>
        )}
        <Seg val={s.land} opts={[{ v: false, l: t('mmPortrait') }, { v: true, l: t('mmLandscape') }]} set={(v) => up({ land: v })} label={t('mmOrient')} />
        <h4>{t('pcGrid')}</h4>
        <Seg val={s.gridBy} opts={[{ v: 'count', l: t('pcByCount') }, { v: 'size', l: t('pcBySize') }]} set={(v) => up({ gridBy: v })} label={t('pcGrid')} />
        {s.gridBy === 'count' ? (
          <>
            <Range label={t('mmCols')} value={s.cols} min={1} max={10} set={(v) => up({ cols: v })} show={String(s.cols)} />
            <Range label={t('mmRows')} value={s.rows} min={1} max={12} set={(v) => up({ rows: v })} show={String(s.rows)} />
          </>
        ) : (
          <div className="pc-2">
            <Num label={t('pcChitW')} value={s.cw} min={10} max={500} step={0.5} unit="mm" set={(v) => up({ cw: v })} />
            <Num label={t('pcChitH')} value={s.ch} min={10} max={800} step={0.5} unit="mm" set={(v) => up({ ch: v })} />
          </div>
        )}
        <small className="pc-hint">{t('pcGridInfo', { n, c: geo.cols, r: geo.rows, w: geo.cw.toFixed(1), h: geo.ch.toFixed(1) })}</small>
        <Range label={t('pcMargin')} value={s.margin} min={0} max={25} step={0.5} set={(v) => up({ margin: v })} show={mm(s.margin)} />
        <Range label={t('pcGx')} value={s.gx} min={0} max={15} step={0.5} set={(v) => up({ gx: v })} show={mm(s.gx)} />
        <Range label={t('pcGy')} value={s.gy} min={0} max={15} step={0.5} set={(v) => up({ gy: v })} show={mm(s.gy)} />
        <Range label={t('pcPad')} value={s.pad} min={0} max={8} step={0.5} set={(v) => up({ pad: v })} show={mm(s.pad)} />
        <h4>{t('pcReadOrder')}</h4>
        <Seg val={s.read} opts={[{ v: 'rows', l: t('pcReadRows') }, { v: 'cols', l: t('pcReadCols') }]} set={(v) => up({ read: v })} label={t('pcReadOrder')} />
      </Sec>

      <Sec title={t('pcSecText')} open>
        <label className="field pc-font">
          <span>{t('pcTypeface')}</span>
          <select value={s.font} onChange={(e) => up({ font: e.target.value as FontId })}>
            {fonts.map((f) => <option key={f.v} value={f.v}>{f.l}</option>)}
          </select>
        </label>
        <Range label={t('pcBase')} value={s.size} min={3} max={16} step={0.5} set={(v) => up({ size: v })} show={t('mmPt', { v: s.size })} />
        {s.size < 5 && <small className="pc-hint pc-warnhint">{t('pcTinyHint')}</small>}
        <Range label={t('pcLh')} value={s.lh} min={0.9} max={2} step={0.05} set={(v) => up({ lh: v })} show={`${s.lh.toFixed(2)}×`} />
        <Range label={t('pcLs')} value={s.ls} min={-0.05} max={0.15} step={0.01} set={(v) => up({ ls: v })} show={`${s.ls.toFixed(2)} em`} />
        <Range label={t('pcPgap')} value={s.pgap} min={0} max={1.5} step={0.05} set={(v) => up({ pgap: v })} show={`${s.pgap.toFixed(2)} em`} />
        <h4>{t('pcAlign')}</h4>
        <Seg val={s.align} opts={[{ v: 'left', l: t('pcLeft') }, { v: 'justify', l: t('pcJustify') }]} set={(v) => up({ align: v })} label={t('pcAlign')} />
        <Toggle on={s.hyph} set={(v) => up({ hyph: v })} label={t('pcHyph')} hint={t('pcHyphHint')} />
      </Sec>

      <Sec title={t('pcSecSides')} open>
        <Seg val={s.sides} opts={[{ v: 1, l: t('oneSide') }, { v: 2, l: t('bothSides') }]} set={(v) => up({ sides: v })} label={t('pcSecSides')} />
        {s.sides === 2 && (
          <>
            <h4>{t('pcFill')}</h4>
            <Seg val={s.order} opts={[{ v: 'pair', l: t('pcFillPair') }, { v: 'fronts', l: t('pcFillFronts') }]} set={(v) => up({ order: v })} label={t('pcFill')} />
            <h4>{t('pcFlip')}</h4>
            <Seg val={s.flip} opts={[{ v: 'long', l: t('pcFlipLong') }, { v: 'short', l: t('pcFlipShort') }]} set={(v) => up({ flip: v })} label={t('pcFlipQ')} />
            <small className="pc-hint">{t(mirrorsAcross(s) ? 'pcMirrorLR' : 'pcMirrorTB')}</small>
            <Toggle on={s.rot} set={(v) => up({ rot: v })} label={t('pcRot')} hint={t('pcRotHint')} />
            <h4>{t('pcWhich')}</h4>
            <Seg val={s.printSides} opts={[{ v: 'both', l: t('pcWhichBoth') }, { v: 'fronts', l: t('pcWhichFronts') }, { v: 'backs', l: t('pcWhichBacks') }]} set={(v) => up({ printSides: v })} label={t('pcWhich')} />
            <small className="pc-hint">{t(s.printSides === 'both' ? 'pcWhichBothHint' : 'pcWhichManual')}</small>
            <Toggle on={s.through} set={(v) => up({ through: v })} label={t('pcThrough')} hint={t('pcThroughHint')} />
          </>
        )}
      </Sec>

      <Sec title={t('pcSecCut')}>
        <h4>{t('pcCut')}</h4>
        <Seg val={s.cut} opts={cuts} set={(v) => up({ cut: v })} label={t('pcCut')} />
        <Toggle on={s.nums} set={(v) => up({ nums: v })} label={t('pcNums')} hint={t('pcNumsHint')} />
        <Toggle on={s.outline} set={(v) => up({ outline: v })} label={t('pcOutline')} hint={t('pcOutlineHint')} />
        <Toggle on={s.ink} set={(v) => up({ ink: v })} label={t('pcInk')} hint={t('pcInkHint')} />
      </Sec>

      <Sec title={t('pcSecShrink')}>
        <p className="pc-hint pc-lead">{t('pcShrinkLead')}</p>
        <Toggle on={s.shrink.sym} set={(v) => upShrink({ sym: v })} label={t('pcShSym')} hint={t('pcShSymHint')} />
        <Toggle on={s.shrink.abbr} set={(v) => upShrink({ abbr: v })} label={t('pcShAbbr')} hint={t('pcShAbbrHint')} />
        <Toggle on={s.shrink.script} set={(v) => upShrink({ script: v })} label={t('pcShScript')} hint={t('pcShScriptHint')} />
        <Toggle on={s.shrink.filler} set={(v) => upShrink({ filler: v })} label={t('pcShFiller')} hint={t('pcShFillerHint')} />
        <Toggle on={s.shrink.vowels} set={(v) => upShrink({ vowels: v })} label={t('pcShVowels')} hint={t('pcShVowelsHint')} />
        {saving && <p className="pc-saving">{t('pcShrinkSaved2', { p: saving.pct, a: saving.sb, b: saving.sa })}</p>}
      </Sec>
      <p className="ed-privacy"><Icon name="shield" size={16} /> {t('pcPrivacy')}</p>
    </div>
  )

  return (
    <section className="tools pc">
      <div className="pc-head">
        <button type="button" className="btn ghost small rz-back" onClick={onBack}><Icon name="back" size={18} /> {t('rzBack')}</button>
        <div className="pc-title">
          <h2 className="rz-h">{t('pcTitle')}</h2>
          <p className="muted rz-lead">{t('pcLead')}</p>
        </div>
      </div>
      <div className="seg pc-tabs" role="tablist">
        {(['write', 'sheet', 'set'] as Tab[]).map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} className={tab === x ? 'on' : ''} onClick={() => setTab(x)}>
            <Icon name={x === 'write' ? 'type' : x === 'sheet' ? 'file' : 'settings'} size={16} /> {t(x === 'write' ? 'pcTabWrite' : x === 'sheet' ? 'pcTabSheet' : 'pcTabSet')}
            {x === 'sheet' && sheets > 0 && <span className="pc-badge">{sheets}</span>}
          </button>
        ))}
      </div>
      <div className={`pc-wrap tab-${tab}`}>
        {writePane}
        {sheetPane}
        {setPane}
      </div>
      {study && <Study cards={cards} s={s} geo={geo} onClose={() => setStudy(false)} t={t} />}
      <input ref={importer} type="file" accept="application/json,.json" hidden onChange={(e) => { void importDoc(e.target.files?.[0]); e.target.value = '' }} />
    </section>
  )
}

