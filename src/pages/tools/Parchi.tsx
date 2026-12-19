/**
 * Parchi (पर्ची): write notes once, and they flow across a grid of small two-sided chits on a sheet of paper. The back
 * of every chit is placed so it lands right behind its front: on the reverse of the sheet (duplex), on a separate
 * page to glue on (glue), or beside it to fold over (fold). Works on this device only: notes are kept in
 * localStorage and can be saved as a .json file.
 */
import { CSSProperties, KeyboardEvent as RKeyboardEvent, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../../components/Icon'
import { Key, useI18n } from '../../lib/i18n'
import { download } from '../editor/io'
import {
  Bind, Box, ChitPos, Cut, DEFAULTS, FONTS, FONT_CSS, FontId, Geo, Guide, PRESETS, PageRef, Paper, Settings, Side,
  backPages, chitsOf, cleanSettings, cutsPerSheet, guides, legibility, makeGeo, margins, mirrorsAcross, mmPx, pageOrder,
  paperCount, perSheet, turnedBacks, twoSided
} from './parchiLayout'
import { Face, Flow, MAX_SHEETS, flow, typeVars } from './parchiFlow'
import { rasterSheet } from './parchiRaster'
import { FontBank, registerFontkit, vectorPage } from './parchiPdf'
import { anyShrink, cleanHtml, markdownToHtml, shrinkBlocks, shrinkText, textOf, toBlocks } from './parchiText'

type T = (k: Key, v?: Record<string, string | number>) => string

/* ------------------------------------------------------------------ saved parchis */

type Doc = { id: string; name: string; html: string; s: Settings; at: number }
type Store = { cur: string; docs: Doc[] }
const STORE_KEY = 'pq-parchi'
const INTRO_KEY = 'pq-parchi-intro'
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

const SAMPLE = `<h2>Thermodynamics</h2><ul><li><b>First law:</b> energy is neither created nor destroyed, ΔU = Q − W.</li><li><b>Second law:</b> heat flows from hot to cold by itself, and the entropy of an isolated system increases.</li><li>Efficiency of a Carnot engine = 1 − T2/T1 (temperatures in kelvin).</li></ul><h3>Gas laws</h3><ol><li>Boyle: PV = constant at fixed temperature.</li><li>Charles: V ∝ T at fixed pressure.</li><li>Ideal gas: PV = nRT, where R = 8.314 J/mol·K.</li></ol><p>Water (H2O) boils at 100 °C at 1 atm because its vapour pressure becomes equal to the outside pressure.</p><h2>Chemistry quick facts</h2><p>Avogadro number = 6.022 × 10^23 per mole. <mark>Very important for numericals.</mark></p><ul><li>CO2 is acidic, CaO is basic, Al2O3 is amphoteric.</li><li>pH = −log[H+]; for pure water at 25 °C the pH is 7.</li><li>Oxidation is loss of electrons and reduction is gain of electrons.</li></ul><h3>Organic</h3><p>Methane CH4, ethane C2H6, propane C3H8: the general formula of alkanes is CnH2n+2, and the number of isomers increases with the number of carbon atoms.</p><hr class="pc-cb"><h2>भारतीय संविधान</h2><ul><li><b>अनुच्छेद 14:</b> कानून के समक्ष समानता।</li><li><b>अनुच्छेद 21:</b> जीवन और व्यक्तिगत स्वतंत्रता का अधिकार।</li><li><b>अनुच्छेद 32:</b> संवैधानिक उपचारों का अधिकार, जिसे डॉ. अंबेडकर ने संविधान का हृदय और आत्मा कहा।</li></ul><p>संविधान 26 नवंबर 1949 को अपनाया गया और 26 जनवरी 1950 को लागू हुआ।</p><h3>Maths</h3><p>(a + b)^2 = a^2 + 2ab + b^2 and (a − b)^2 = a^2 − 2ab + b^2. The sum of the first n natural numbers is n(n + 1)/2, and the sum of their squares is n(n + 1)(2n + 1)/6.</p><p>Area of a circle = πr^2, circumference = 2πr. Volume of a sphere = 4/3 πr^3, surface area = 4πr^2. Use <code>log(a·b) = log a + log b</code> to split products.</p>`

/* ------------------------------------------------------------------ small UI parts */

function Toggle({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: ReactNode }) {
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
        {unit && <small>{unit}</small>}
      </span>
    </label>
  )
}

function Seg<V extends string | number | boolean>({ val, opts, set, label, disabled }: { val: V; opts: { v: V; l: string; off?: boolean }[]; set: (v: V) => void; label: string; disabled?: boolean }) {
  return (
    <div className="seg pc-seg" role="radiogroup" aria-label={label}>
      {opts.map((x) => (
        <button key={String(x.v)} type="button" role="radio" aria-checked={val === x.v} className={val === x.v ? 'on' : ''} disabled={disabled || x.off} onClick={() => set(x.v)}>{x.l}</button>
      ))}
    </div>
  )
}

function Sec({ title, sum, children, open = false }: { title: string; sum?: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="pc-sec" open={open}>
      <summary><span>{title}</span>{sum && <small className="pc-sec-sum">{sum}</small>}<Icon name="chevr" size={16} className="pc-sec-chev" /></summary>
      <div className="pc-sec-body">{children}</div>
    </details>
  )
}

function Meter({ v, tone, label, side, note }: { v: number; tone: 'good' | 'warn' | 'bad'; label: string; side?: string; note: string }) {
  return (
    <div className="pc-meter">
      <div className="pc-meter-row"><b>{label}</b>{side && <small>{side}</small>}</div>
      <div className="pc-meter-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={label}>
        <i className={`pc-meter-fill ${tone}`} style={{ width: `${Math.max(4, Math.min(100, v * 100))}%` }} />
      </div>
      <small className="pc-hint">{note}</small>
    </div>
  )
}

/* ------------------------------------------------------------------ sheets */

const SCISSORS = 'M-0.55,-0.75a0.5,0.5 0 1,0 -1,0a0.5,0.5 0 1,0 1,0M-0.55,0.75a0.5,0.5 0 1,0 -1,0a0.5,0.5 0 1,0 1,0M-0.62,-0.5L1.7,0.75M-0.62,0.5L1.7,-0.75'
const guideCol = (ink: boolean) => (ink ? '#b3b3b3' : '#8a8a8a')
const DASH: Record<'solid' | 'dash' | 'fold', string | undefined> = { solid: undefined, dash: '1.4 1', fold: '0.3 0.7' }

function GuidesSvg({ list, W, H, ink }: { list: Guide[]; W: number; H: number; ink: boolean }) {
  if (!list.length) return null
  const col = guideCol(ink)
  return (
    <svg className="pc-guides" viewBox={`0 0 ${W} ${H}`} width={`${W}mm`} height={`${H}mm`} aria-hidden="true">
      {list.map((g, i) => g.k === 'line'
        ? <line key={i} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} stroke={col} strokeWidth={g.st === 'fold' ? 0.15 : 0.18} strokeDasharray={DASH[g.st]} strokeLinecap={g.st === 'fold' ? 'round' : undefined} />
        : <path key={i} d={SCISSORS} transform={`translate(${g.x} ${g.y}) rotate(${g.rot})`} fill="none" stroke={col} strokeWidth={0.22} />)}
    </svg>
  )
}

/** Draws the same guides onto a canvas (picture PDF), `dpi` px per inch. */
function drawGuides(g: CanvasRenderingContext2D, list: Guide[], dpi: number, ink: boolean) {
  const k = dpi / 25.4
  g.save()
  g.strokeStyle = guideCol(ink)
  for (const x of list) {
    if (x.k === 'line') {
      g.lineWidth = (x.st === 'fold' ? 0.15 : 0.18) * k
      g.setLineDash(x.st === 'dash' ? [1.4 * k, 1 * k] : x.st === 'fold' ? [0.3 * k, 0.7 * k] : [])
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

/** What prints on one side of a sheet: every chit face box, as laid out before the 180° page turn. */
type Item = { box: Box; side: Side; chit: number; turned: boolean }
function itemsFor(s: Settings, chits: ChitPos[], side: Side): Item[] {
  const tb = turnedBacks(s)
  const out: Item[] = []
  chits.forEach((c, i) => {
    if (side === 'f') out.push({ box: c.front, side: 'f', chit: i, turned: false })
    if (c.back && c.backSide === side) out.push({ box: c.back, side: 'b', chit: i, turned: tb })
  })
  return out
}

/** Cut and fold guides of one page side (before the 180° page turn). */
function guidesFor(s: Settings, geo: Geo, chits: ChitPos[], side: Side): Guide[] {
  if (side === 'b') return guides(s.cut, s.ticks, chits.map((c) => c.back!).filter(Boolean), [], geo.W, geo.H)
  return guides(s.cut, s.ticks, chits.map((c) => c.cut), chits.map((c) => c.fold!).filter(Boolean), geo.W, geo.H)
}

type FaceMap = Map<string, Face>
type SheetProps = {
  s: Settings; geo: Geo; chits: ChitPos[]; sheet: number; side: Side; faces: FaceMap; label: (chit: number, side: Side) => string
  through?: boolean; overT: string; screen?: boolean
}

/** Faint gutter strips and the margin box (screen only): where the paper gets thrown away. */
function Waste({ geo, items }: { geo: Geo; items: Item[] }) {
  if (!items.length) return null
  const xs = [...new Set(items.flatMap((i) => [Math.round(i.box.x * 100) / 100]))].sort((a, b) => a - b)
  const bands: Box[] = []
  const top = Math.min(...items.map((i) => i.box.y)), bot = Math.max(...items.map((i) => i.box.y + i.box.h))
  const lef = Math.min(...items.map((i) => i.box.x)), rig = Math.max(...items.map((i) => i.box.x + i.box.w))
  const w = items[0].box.w, h = items[0].box.h
  for (let i = 1; i < xs.length; i++) { const g0 = xs[i - 1] + w; if (xs[i] - g0 > 0.05) bands.push({ x: g0, y: top, w: xs[i] - g0, h: bot - top }) }
  const ys = [...new Set(items.map((i) => Math.round(i.box.y * 100) / 100))].sort((a, b) => a - b)
  for (let i = 1; i < ys.length; i++) { const g0 = ys[i - 1] + h; if (ys[i] - g0 > 0.05) bands.push({ x: lef, y: g0, w: rig - lef, h: ys[i] - g0 }) }
  return (
    <svg className="pc-guides pc-scr pc-waste" viewBox={`0 0 ${geo.W} ${geo.H}`} width={`${geo.W}mm`} height={`${geo.H}mm`} aria-hidden="true">
      <rect x={0} y={0} width={geo.W} height={geo.H} className="pc-waste-m" />
      <rect x={lef} y={top} width={rig - lef} height={bot - top} className="pc-waste-in" />
      {bands.map((b, i) => <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} className="pc-waste-g" />)}
    </svg>
  )
}

function Layer({ s, geo, chits, sheet, side, faces, label, overT, rot, screen }: Omit<SheetProps, 'through'> & { rot: boolean }) {
  const items = itemsFor(s, chits, side)
  const pad = `${s.pad}mm`
  return (
    <div className={`pc-layer${rot ? ' pc-rot' : ''}`}>
      {screen && <Waste geo={geo} items={items} />}
      {items.map((it) => {
        const b = it.box
        const f = faces.get(`${sheet}${it.side}${it.chit}`)
        const cls = `pc-chit${f ? '' : ' pc-empty'}${f?.over ? ' pc-over' : ''}${!f && s.outline ? ' pc-ol' : ''}${it.turned ? ' pc-turn' : ''}`
        return (
          <div key={`${it.side}${it.chit}`} className={cls} style={{ left: `${b.x}mm`, top: `${b.y}mm`, width: `${b.w}mm`, height: `${b.h}mm`, padding: pad }}>
            {f && <div className="pc-in" lang="en" style={{ width: `${geo.iw}mm` }} dangerouslySetInnerHTML={{ __html: f.html }} />}
            {s.nums && (f || s.outline) && <span className="pc-no" style={{ right: pad, bottom: `${Math.max(0.6, s.pad * 0.5)}mm` }}>{label(it.chit, it.side)}</span>}
            {f?.over && <span className="pc-warn pc-scr" title={overT}>!</span>}
          </div>
        )
      })}
      <GuidesSvg list={guidesFor(s, geo, chits, side)} W={geo.W} H={geo.H} ink={s.ink} />
    </div>
  )
}

function Sheet(p: SheetProps) {
  const { s, geo, sheet, side, through } = p
  const vars = typeVars(p.s) as CSSProperties
  const ghost = through && backPages(s)
  const mirror = mirrorsAcross(s) ? 'scaleX(-1)' : 'scaleY(-1)'
  return (
    <div className={`pc-sheet${s.ink ? ' pc-ink' : ''}`} data-k={`${sheet}${side}`} style={{ ...vars, width: `${geo.W}mm`, height: `${geo.H}mm` }}>
      {ghost && (
        <div className="pc-thru pc-scr" style={{ transform: side === 'f' ? mirror : `${s.rot ? 'rotate(180deg) ' : ''}${mirror}` }}>
          <Layer {...p} side={side === 'f' ? 'b' : 'f'} rot={false} screen={false} />
        </div>
      )}
      <Layer {...p} rot={side === 'b' && s.rot} />
    </div>
  )
}

/** A sheet shown at `k` × its size, or scaled down to the width it gets on screen. */
function Scaled({ W, H, width, k: kk, children, cap, sub }: { W: number; H: number; width: number; k?: number; children: ReactNode; cap: string; sub?: string }) {
  const k = kk ?? Math.min(1.6, Math.max(0.1, width / mmPx(W)))
  return (
    <figure className="pc-fig">
      <div className="pc-scale" style={{ width: mmPx(W) * k, height: mmPx(H) * k }}>
        <div style={{ transform: `scale(${k})`, transformOrigin: '0 0', width: `${W}mm`, height: `${H}mm` }}>{children}</div>
      </div>
      <figcaption>{cap}{sub && <small>{sub}</small>}</figcaption>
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

const blockNow = () => { try { return String(document.queryCommandValue('formatBlock') || '').toLowerCase().replace(/[<>]/g, '') } catch { return '' } }
const stateNow = (c: string) => { try { return document.queryCommandState(c) } catch { return false } }

function runCmd(c: Cmd) {
  const ex = (a: string, v?: string) => document.execCommand(a, false, v)
  switch (c) {
    case 'h1': case 'h2': case 'h3': ex('formatBlock', blockNow() === c ? 'p' : c); break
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
      if (/h[1-6]/.test(blockNow())) ex('formatBlock', 'p')
      break
    }
  }
}

type Act = { b: boolean; i: boolean; u: boolean; blk: string }

function Editor({ docId, html, onHtml, badges, t }: { docId: string; html: string; onHtml: (h: string) => void; badges: Map<number, string>; t: T }) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState('3')
  const [act, setAct] = useState<Act>({ b: false, i: false, u: false, blk: '' })
  const [marks, setMarks] = useState<{ top: number; l: string }[]>([])
  const [rev, setRev] = useState(0)
  // load the parchi's notes when another one is opened (the editor is not re-rendered while typing)
  useLayoutEffect(() => {
    if (ref.current) ref.current.innerHTML = html
    try { document.execCommand('defaultParagraphSeparator', false, 'p') } catch { /* old browsers */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId])
  // which formatting the cursor is in, for the toolbar
  useEffect(() => {
    const h = () => {
      const el = ref.current
      const n = document.getSelection()?.anchorNode
      if (!el || !n || !el.contains(n)) return
      setAct({ b: stateNow('bold'), i: stateNow('italic'), u: stateNow('underline'), blk: blockNow() })
    }
    document.addEventListener('selectionchange', h)
    return () => document.removeEventListener('selectionchange', h)
  }, [])
  // chit labels beside the notes: where each paragraph starts on paper
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const out: { top: number; l: string }[] = []
    let last = ''
    el.childNodes.forEach((c, i) => {
      const l = badges.get(i)
      if (!l || l === last || c.nodeType !== 1) return
      last = l
      out.push({ top: (c as HTMLElement).offsetTop, l })
    })
    setMarks(out)
  }, [badges, rev])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setRev((r) => r + 1))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const changed = () => { if (ref.current) onHtml(ref.current.innerHTML) }
  const cmd = (c: Cmd) => { ref.current?.focus(); runCmd(c); changed(); setAct({ b: stateNow('bold'), i: stateNow('italic'), u: stateNow('underline'), blk: blockNow() }) }
  const onKey = (e: RKeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey
    if (!mod) return
    const k = e.key.toLowerCase()
    if (k === 'enter') { e.preventDefault(); cmd(e.shiftKey ? 'sheet' : 'chit') }
    else if (e.shiftKey && k === 'h') { e.preventDefault(); cmd('hl') }
    else if (!e.shiftKey && !e.altKey && (k === '1' || k === '2' || k === '3')) { e.preventDefault(); cmd(`h${k}` as Cmd) }
  }
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault()
    const h = e.clipboardData.getData('text/html')
    const tx = e.clipboardData.getData('text/plain')
    const mdLike = /^\s*(#{1,3}\s|[-*•]\s|\d+[.)]\s)|\*\*[^*]+\*\*|==[^=]+==|`[^`]+`/m.test(tx)
    const richHtml = !!h && /<(b|strong|em|i|u|h[1-6]|li|mark|code)\b/i.test(h)
    const clean = h && (richHtml || !mdLike) ? cleanHtml(h) : markdownToHtml(tx)
    if (clean) document.execCommand('insertHTML', false, clean)
    else if (tx) document.execCommand('insertText', false, tx)
    changed()
  }
  const B = ({ c, label, children, cls = '', on }: { c: Cmd; label: string; children: ReactNode; cls?: string; on?: boolean }) => (
    <button type="button" className={`pc-tb ${cls}${on ? ' on' : ''}`} title={label} aria-label={label} aria-pressed={on === undefined ? undefined : on} onMouseDown={(e) => e.preventDefault()} onClick={() => cmd(c)}>{children}</button>
  )
  return (
    <div className="pc-edw">
      <div className="pc-tools" role="toolbar" aria-label={t('pcToolbar')}>
        <B c="h1" label={t('pcH1')} on={act.blk === 'h1'}>H1</B>
        <B c="h2" label={t('pcH2')} on={act.blk === 'h2'}>H2</B>
        <B c="h3" label={t('pcH3')} on={act.blk === 'h3'}>H3</B>
        <span className="pc-tsep" />
        <B c="b" label={t('pcBold')} cls="pc-tb-b" on={act.b}>B</B>
        <B c="i" label={t('pcItalic')} cls="pc-tb-i" on={act.i}>I</B>
        <B c="u" label={t('pcUnder')} cls="pc-tb-u" on={act.u}>U</B>
        <B c="hl" label={t('pcHl')}><Icon name="highlighter" size={17} /></B>
        <select className="pc-size" aria-label={t('pcSize')} title={t('pcSize')} value={size}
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
      <div className="pc-edscroll">
        <div className="pc-marks" aria-hidden="true">
          {marks.map((m, i) => <span key={i} className="pc-mark" style={{ top: m.top }} title={t('pcMarkTip', { l: m.l })}>{m.l}</span>)}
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
    </div>
  )
}

/* ------------------------------------------------------------------ study cards */

type Card = { no: number; front?: Face; back?: Face }

function Study({ cards, s, geo, onClose, t }: { cards: Card[]; s: Settings; geo: Geo; onClose: () => void; t: T }) {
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
  const two = twoSided(s)
  // the chit at its printed size, enlarged to fit the card
  const maxH = Math.max(200, window.innerHeight - 260)
  const k = Math.min(w / mmPx(geo.cw), maxH / mmPx(geo.ch))
  const face = (f: Face | undefined, back: boolean) => (
    <div className={`pc-card-face${back ? ' back' : ''}`} style={{ width: mmPx(geo.cw) * k, height: mmPx(geo.ch) * k }}>
      <div className="pc-card-paper" style={{ ...(typeVars(s) as CSSProperties), width: `${geo.cw}mm`, height: `${geo.ch}mm`, padding: `${s.pad}mm`, transform: `scale(${k})` }}>
        {f ? <div className="pc-in" lang="en" style={{ width: `${geo.iw}mm` }} dangerouslySetInnerHTML={{ __html: f.html }} /> : <p className="pc-card-none">{t('pcStudyNoBack')}</p>}
      </div>
      <span className="pc-card-tag">{c.no}{two ? (back ? 'B' : 'F') : ''}</span>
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
              {face(two ? c.back : undefined, true)}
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

/* ------------------------------------------------------------------ dialogs */

function Modal({ label, onClose, children }: { label: string; onClose?: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!onClose) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return createPortal(
    <div className="pc-ov" onClick={onClose}>
      <div className="pc-dlg card" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>,
    document.body
  )
}

export type OutOpts = { which: 'both' | 'fronts' | 'backs'; from: number; to: number; test: boolean }

function PrintBox({ s, sheets, n, mode, busy, onClose, onGo, t }: {
  s: Settings; sheets: number; n: number; mode: 'print' | 'pdf'; busy: string; onClose: () => void; onGo: (how: 'print' | 'pdf', o: OutOpts) => void; t: T
}) {
  const [which, setWhich] = useState<OutOpts['which']>('both')
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(Math.max(1, sheets))
  const [test, setTest] = useState(false)
  const paper: Record<Paper, string> = { a4: 'A4', a5: 'A5', a3: 'A3', letter: 'Letter', legal: 'Legal', custom: t('pcCustomPaper') }
  const opts = { which: backPages(s) ? which : 'both', from: Math.min(from, to), to: Math.max(from, to), test } as OutOpts
  const go = (how: 'print' | 'pdf') => onGo(how, opts)
  const turnTxt = turnedBacks(s) ? t('pcTestTurn') : ''
  return (
    <Modal label={t(mode === 'pdf' ? 'pcPdf' : 'pcPrint')} onClose={busy ? undefined : onClose}>
      <h3 className="pc-dlg-h">{t(mode === 'pdf' ? 'pcPdf' : 'pcPrint')}</h3>
      <p className="pc-dlg-sum">{t('pcDlgSum', { s: paperCount(s, sheets), p: paper[s.paper], n })} {bindHint(s, sheets, t)}</p>
      <div className="pc-dlg-sec">
        <h4>{t('pcSetPrinter')}</h4>
        <ol className="pc-check">
          <li>{t('pcChk100')}</li>
          <li>{t('pcChkMargins')}</li>
          <li>{s.bind === 'duplex' ? t('pcChkDuplexOn', { e: t(s.flip === 'long' ? 'pcEdgeLong' : 'pcEdgeShort') }) : s.bind === 'glue' ? t('pcChkGlue') : t('pcChkDuplexOff')}</li>
          <li>{t('pcChkPaper')}</li>
        </ol>
      </div>
      {backPages(s) && !test && (
        <div className="pc-dlg-sec">
          <h4>{t('pcWhich')}</h4>
          <Seg val={which} opts={[{ v: 'both', l: t('pcWhichBoth') }, { v: 'fronts', l: t('pcWhichFronts') }, { v: 'backs', l: t('pcWhichBacks') }]} set={setWhich} label={t('pcWhich')} />
          <small className="pc-hint">{t(which === 'both' ? (s.bind === 'glue' ? 'pcWhichGlueHint' : 'pcWhichBothHint') : 'pcWhichManual')}</small>
        </div>
      )}
      {sheets > 1 && !test && (
        <div className="pc-2">
          <Num label={t('pcFrom')} value={from} min={1} max={sheets} set={(v) => setFrom(Math.round(v))} unit="" />
          <Num label={t('pcTo')} value={to} min={1} max={sheets} set={(v) => setTo(Math.round(v))} unit="" />
        </div>
      )}
      <Toggle on={test} set={setTest} label={t('pcTest')} hint={t('pcTestHint', { turn: turnTxt })} />
      {mode === 'pdf' && <small className="pc-hint">{t('pcPdfVector')}</small>}
      {busy && <p className="muted pc-busy">{busy}</p>}
      <div className="pc-dlg-acts">
        <button type="button" className="btn" disabled={!!busy} onClick={onClose}>{t('pcCancel')}</button>
        <button type="button" className={`btn${mode === 'pdf' ? ' primary' : ''}`} disabled={!!busy} onClick={() => go('pdf')}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="download" size={18} />} {t(test ? 'pcDoTestPdf' : 'pcPdf')}
        </button>
        <button type="button" className={`btn${mode === 'print' ? ' primary' : ''}`} disabled={!!busy} onClick={() => go('print')}>
          <Icon name="printer" size={18} /> {t(test ? 'pcDoTest' : 'pcPrint')}
        </button>
      </div>
    </Modal>
  )
}

function bindHint(s: Settings, sheets: number, t: T): string {
  const turn = turnedBacks(s) ? t('pcHintTurn') : ''
  switch (s.bind) {
    case 'duplex': return t('pcHintDuplex', { how: t(mirrorsAcross(s) ? 'pcHowLR' : 'pcHowTB') }) + turn
    case 'glue': return (sheets === 1 ? t('pcHintGlue1') : t('pcHintGlue', { n: sheets, m: sheets + 1, t: sheets * 2 })) + turn
    case 'fold': return t('pcHintFold') + turn
    default: return t('pcHintSingle')
  }
}

/** Test sheet: every chit box numbered on both faces, with an arrow pointing up. Same placement as the real job. */
function calFaces(s: Settings, chits: ChitPos[], geo: Geo, t: T): FaceMap {
  const m: FaceMap = new Map()
  const fs = Math.max(2.2, Math.min(geo.cw, geo.ch) * 0.2)
  chits.forEach((_, i) => {
    const mk = (side: Side) => `<div class="pc-cal" style="font-size:${fs.toFixed(2)}mm;height:${geo.ih.toFixed(2)}mm"><span>▲</span><b>${i + 1}${twoSided(s) ? side.toUpperCase() : ''}</b><small>${t(side === 'f' ? 'pcCalF' : 'pcCalB')}</small></div>`
    m.set(`0f${i}`, { sheet: 0, cell: i, side: 'f', html: mk('f'), fill: 1, over: false, words: 0 })
    if (twoSided(s)) m.set(`0b${i}`, { sheet: 0, cell: i, side: 'b', html: mk('b'), fill: 1, over: false, words: 0 })
  })
  return m
}

/* ------------------------------------------------------------------ Parchi */

type Res = { flow: Flow; base: Flow | null; chars: [number, number] }
type Tab = 'write' | 'sheet' | 'set'
type View = 'both' | 'fronts' | 'backs'

const EMPTY_FLOW: Flow = { faces: [], sheets: 0, capped: false, src: new Map() }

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
  const [info, setInfo] = useState('')
  const [saved, setSaved] = useState(true)
  const [study, setStudy] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [edRev, setEdRev] = useState(0)
  const [pw, setPw] = useState(360)
  const [view, setView] = useState<View>('both')
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [dlg, setDlg] = useState<'print' | 'pdf' | null>(null)
  const [intro, setIntro] = useState(() => { try { return !localStorage.getItem(INTRO_KEY) } catch { return false } })
  const [undo, setUndo] = useState<{ id: string; html: string; shrink: Settings['shrink'] } | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const sheetsRef = useRef<HTMLDivElement>(null)
  const calRef = useRef<HTMLDivElement>(null)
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
  const chits = useMemo(() => chitsOf(s, geo), [s, geo])
  const n = chits.length

  useEffect(() => {
    const id = setTimeout(() => {
      const host = hostRef.current
      if (!host) return
      const body = new DOMParser().parseFromString(`<body>${doc.html}</body>`, 'text/html').body
      const blocks = toBlocks(body)
      const on = anyShrink(s.shrink)
      const sb = on ? shrinkBlocks(blocks, s.shrink) : blocks
      const f = n ? flow(sb, s, geo, n, host) : EMPTY_FLOW
      const base = on && n ? flow(blocks, s, geo, n, host) : null
      const len = (bs: typeof blocks) => bs.reduce((a, b) => a + textOf(b.html).length, 0)
      setRes({ flow: f, base, chars: [len(blocks), on ? len(sb) : 0] })
    }, 160)
    return () => clearTimeout(id)
  }, [doc.html, s, geo, n, fontTick])

  // width the sheets get on screen
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setPw(Math.max(200, el.clientWidth - 24)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const flowR = res?.flow
  const faces = useMemo(() => {
    const m: FaceMap = new Map()
    flowR?.faces.forEach((f) => m.set(`${f.sheet}${f.side}${f.cell}`, f))
    return m
  }, [flowR])
  const sheets = flowR?.sheets || 0
  const two = twoSided(s)
  const labelFor = (sheet: number) => (chit: number, side: Side) => `${sheet * n + chit + 1}${two ? (side === 'f' ? 'F' : 'B') : ''}`

  // editor margin labels: the chit each top-level paragraph starts on
  const badges = useMemo(() => {
    const m = new Map<number, string>()
    flowR?.src.forEach((sl, i) => m.set(i, `${sl.sheet * n + sl.cell + 1}${two ? (sl.side === 'f' ? 'F' : 'B') : ''}`))
    return m
  }, [flowR, n, two])

  const stats = useMemo(() => {
    const list = flowR?.faces || []
    const words = list.reduce((a, f) => a + f.words, 0)
    const used = new Set(list.map((f) => f.sheet * n + f.cell)).size
    const fill = list.length ? list.reduce((a, f) => a + Math.min(1, f.fill), 0) / list.length : 0
    return {
      words, faces: list.length, total: sheets * perSheet(s, n), chits: used, wpc: used ? Math.round(words / used) : 0,
      fill, over: list.filter((f) => f.over).length, paper: paperCount(s, sheets), cuts: cutsPerSheet(s, geo)
    }
  }, [flowR, n, sheets, s, geo])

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

  // Ctrl/⌘ P opens the print box instead of printing the whole app
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'p') { e.preventDefault(); if (sheets) setDlg('print') }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [sheets])

  /** Page elements for the chosen output, in printer order. */
  const outEls = (o: OutOpts): { el: HTMLElement; side: Side }[] => {
    if (o.test) {
      const root = calRef.current
      if (!root) return []
      return [...root.querySelectorAll<HTMLElement>('.pc-sheet')].map((el) => ({ el, side: (el.dataset.k?.slice(-1) || 'f') as Side }))
    }
    const root = sheetsRef.current
    if (!root) return []
    const refs: PageRef[] = pageOrder(s, o.from - 1, o.to - 1, o.which)
    return refs.map((r) => ({ el: root.querySelector<HTMLElement>(`.pc-sheet[data-k="${r.sheet}${r.side}"]`), side: r.side })).filter((x): x is { el: HTMLElement; side: Side } => !!x.el)
  }

  const doPrint = async (o: OutOpts) => {
    setErr('')
    try { await printSheets(outEls(o).map((x) => x.el), geo.W, geo.H, doc.name || t('pcTitle')) } catch { setErr(t('pcFail')) }
  }

  const makePdf = async (o: OutOpts) => {
    if (busy) return
    setErr(''); setInfo('')
    const list = outEls(o)
    if (!list.length) return
    const off = document.createElement('div')
    off.className = 'pc-off'
    document.body.appendChild(off)
    try {
      setBusy(t('pcMaking', { i: 1, n: list.length }))
      const lib = await import('pdf-lib')
      try { await document.fonts.ready } catch { /* go on */ }
      const pdf = await lib.PDFDocument.create()
      pdf.setTitle(doc.name || t('pcTitle'))
      pdf.setCreator('PrintQR Parchi')
      let bank: FontBank | null = null
      try {
        await registerFontkit(pdf)
        bank = new FontBank(pdf)
        await bank.warm([FONTS[s.font], 'system-ui'])
      } catch { bank = null }
      let pictures = 0
      const Wpt = (geo.W / 25.4) * 72, Hpt = (geo.H / 25.4) * 72
      for (let i = 0; i < list.length; i++) {
        setBusy(t('pcMaking', { i: i + 1, n: list.length }))
        await new Promise((r) => setTimeout(r, 0))
        const c = list[i].el.cloneNode(true) as HTMLElement
        c.querySelectorAll('.pc-scr, .pc-guides').forEach((x) => x.remove())
        const rot = !!c.querySelector('.pc-rot')
        c.querySelectorAll('.pc-rot').forEach((x) => x.classList.remove('pc-rot'))
        const turned = [...c.querySelectorAll<HTMLElement>('.pc-turn')]
        turned.forEach((x) => x.classList.remove('pc-turn'))
        off.innerHTML = ''
        off.appendChild(c)
        const gl = guidesFor(s, geo, chits, list[i].side)
        let done = false
        if (bank) {
          try {
            await vectorPage(lib, pdf, bank, c, { W: geo.W, H: geo.H, turned, rot, guides: gl, guideCol: guideCol(s.ink), scissors: SCISSORS, dpi: PDF_DPI, title: doc.name })
            done = true
          } catch { done = false }
        }
        if (!done) {
          pictures++
          const canvas = rasterSheet(c, PDF_DPI, turned)
          const g = canvas.getContext('2d')!
          drawGuides(g, gl, canvas.width / (geo.W / 25.4), s.ink)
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
      }
      const bytes = await pdf.save()
      const safe = (doc.name || 'parchi').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'parchi'
      download(new Blob([bytes], { type: 'application/pdf' }), `${safe}${o.test ? ' test' : ''}.pdf`)
      if (pictures) setInfo(t('pcPdfPictures'))
      setDlg(null)
    } catch { setErr(t('pcFail')) } finally { off.remove(); setBusy('') }
  }

  const onGo = (how: 'print' | 'pdf', o: OutOpts) => {
    if (how === 'pdf') { void makePdf(o); return }
    setDlg(null)
    void doPrint(o)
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
    const data = { app: 'printqr-parchi', v: 2, name: doc.name, html: doc.html, settings: doc.s }
    const safe = (doc.name || 'parchi').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'parchi'
    download(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `${safe}.parchi.json`)
  }
  const importDoc = async (f: File | undefined) => {
    if (!f) return
    setErr('')
    try {
      if (f.size > 4e6) throw new Error('big')
      const j = JSON.parse(await f.text()) as { name?: string; title?: string; html?: string; settings?: unknown; s?: unknown }
      if (typeof j.html !== 'string') throw new Error('shape')
      const d: Doc = { id: newId(), name: String(j.name || j.title || f.name.replace(/\.json$/i, '').replace(/\.parchi$/i, '')).slice(0, 80), html: cleanHtml(j.html), s: cleanSettings(j.settings ?? j.s), at: Date.now() }
      setStore((st) => ({ cur: d.id, docs: [d, ...st.docs] }))
    } catch { setErr(t('pcImportFail')) }
  }
  const closeIntro = () => { try { localStorage.setItem(INTRO_KEY, '1') } catch { /* fine */ } setIntro(false) }

  /** Makes the switched-on shortenings part of the notes themselves (can be undone right after). */
  const rewrite = () => {
    if (!anyShrink(s.shrink) || !window.confirm(t('pcRewriteAsk'))) return
    const d = document.createElement('div')
    d.innerHTML = doc.html
    const tw = document.createTreeWalker(d, NodeFilter.SHOW_TEXT)
    for (let x = tw.nextNode(); x; x = tw.nextNode()) x.nodeValue = shrinkText(x.nodeValue || '', s.shrink)
    setUndo({ id: doc.id, html: doc.html, shrink: { ...s.shrink } })
    upDoc({ html: cleanHtml(d.innerHTML), s: { ...s, shrink: { sym: false, abbr: false, script: false, filler: false, vowels: false } } })
    setEdRev((r) => r + 1)
  }
  const undoRewrite = () => {
    if (!undo || undo.id !== doc.id) return
    upDoc({ html: undo.html, s: { ...s, shrink: undo.shrink } })
    setUndo(null)
    setEdRev((r) => r + 1)
  }

  const mm = (v: number) => t('mmMmVal', { v })
  const geoErr: Record<Exclude<Geo['err'], ''>, Key> = { margins: 'pcErrMargins', cells: 'pcErrCells', padW: 'pcErrPadW', padH: 'pcErrPadH' }
  const fonts: { v: FontId; l: Key; d: Key }[] = [
    { v: 'atk', l: 'pcFAtk', d: 'pcFAtkN' }, { v: 'narrow', l: 'pcFNarrow', d: 'pcFNarrowN' }, { v: 'serif', l: 'pcFSerif', d: 'pcFSerifN' },
    { v: 'deva', l: 'pcFDeva', d: 'pcFDevaN' }, { v: 'mono', l: 'pcFMono', d: 'pcFMonoN' }, { v: 'hand', l: 'pcFHand', d: 'pcFHandN' }, { v: 'sans', l: 'pcFSans', d: 'pcFSansN' }
  ]
  const cuts: { v: Cut; l: string }[] = [
    { v: 'dashed', l: t('pcCutDashed') }, { v: 'solid', l: t('pcCutSolid') }, { v: 'scissors', l: t('pcCutScissors') }, { v: 'none', l: t('pcCutNone') }
  ]
  const binds: { v: Bind; l: string }[] = [
    { v: 'duplex', l: t('pcBDuplex') }, { v: 'fold', l: t('pcBFold') }, { v: 'glue', l: t('pcBGlue') }, { v: 'single', l: t('pcBSingle') }
  ]
  const bindH: Record<Bind, Key> = { duplex: 'pcBDuplexH', fold: 'pcBFoldH', glue: 'pcBGlueH', single: 'pcBSingleH' }
  const papers: { v: Paper; l: string }[] = [
    { v: 'a4', l: 'A4' }, { v: 'a5', l: 'A5' }, { v: 'a3', l: 'A3' },
    { v: 'letter', l: 'Letter' }, { v: 'legal', l: 'Legal' }, { v: 'custom', l: t('pcCustom') }
  ]
  const hasText = !!textOf(doc.html).trim()
  const saving = res && res.base ? { pct: res.chars[0] ? Math.round((1 - res.chars[1] / res.chars[0]) * 100) : 0, before: res.base.faces.length, after: res.flow.faces.length, sb: res.base.sheets, sa: res.flow.sheets } : null
  const leg = legibility(s)
  const legTone = leg.level <= 1 ? 'good' : leg.level <= 3 ? 'warn' : 'bad'
  const mg = margins(s)
  const minM = Math.min(mg.t, mg.r, mg.b, mg.l)
  const foldOdd = s.bind === 'fold' && geo.cols % 2 === 1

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
            <button type="button" onClick={(e) => { setIntro(true); (e.currentTarget.closest('details') as HTMLDetailsElement).open = false }}><Icon name="info" size={16} /> {t('pcAbout')}</button>
            <button type="button" className="pc-danger" onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; delDoc() }}><Icon name="trash" size={16} /> {t('pcDelete')}</button>
          </div>
        </details>
      </div>
      <Editor key={`${doc.id}:${edRev}`} docId={`${doc.id}:${edRev}`} html={doc.html} badges={badges} onHtml={(h) => { if (h !== doc.html) upDoc({ html: h }) }} t={t} />
      <div className="pc-foot">
        <small className="muted">{saved ? t('pcSaved') : t('pcSaving')}</small>
        <small className="muted pc-kbd">{t('pcKeys')}</small>
      </div>
    </div>
  )

  const fillTone = stats.fill > 0.85 ? 'good' : stats.fill > 0.5 ? 'warn' : 'bad'
  const statBlock = (
    <div className="pc-numbers">
      <div className="pc-stats" role="status">
        <span><b>{stats.words}</b>{t('pcStWords')}</span>
        <span><b>{stats.faces}</b>{t('pcStFaces')}</span>
        <span><b>{stats.paper}</b>{t('pcStPaper')}</span>
        <span><b>{n}</b>{t('pcStPer')}</span>
        <span><b>{stats.wpc}</b>{t('pcStWpc')}</span>
        <span><b>{stats.cuts}</b>{t('pcStCuts')}</span>
      </div>
      {stats.faces > 0 && <Meter v={stats.fill} tone={fillTone} label={t('pcFillLbl', { p: Math.round(stats.fill * 100) })} note={t(stats.fill < 0.6 ? 'pcFillLow' : 'pcFillOk')} />}
    </div>
  )

  const showF = view !== 'backs' || !backPages(s)
  const showB = backPages(s) && view !== 'fronts'
  const fitW = (pairW: boolean) => (two && backPages(s) && pairW && pw > 560 ? (pw - 16) / 2 : pw)
  const kz = zoom === 'fit' ? undefined : zoom
  const fitK = Math.min(1.6, Math.max(0.1, fitW(showF && showB) / mmPx(geo.W)))
  const curK = kz ?? fitK
  const setZ = (v: number) => setZoom(Math.min(2, Math.max(0.2, Math.round(v * 10) / 10)))
  const gridSub = t('pcCapGrid', { c: geo.cols, r: geo.rows, w: geo.cw.toFixed(1), h: geo.ch.toFixed(1) })
  const capF = (i: number) => s.bind === 'glue' ? t('pcCapGlueF', { p: i + 1, i: i + 1 }) : s.bind === 'fold' ? t('pcCapFold', { i: i + 1 }) : two ? t('pcCapFront', { i: i + 1 }) : t('pcCapSheet', { i: i + 1 })
  const capB = (i: number) => s.bind === 'glue' ? t(s.rot ? 'pcCapGlueBRot' : 'pcCapGlueB', { p: sheets + i + 1, i: i + 1 }) : t(s.rot ? 'pcCapBackRot' : 'pcCapBack', { i: i + 1 })

  const sheetPane = (
    <div className="pc-pane pc-sheetpane" ref={stage}>
      {statBlock}
      <div className="pc-acts">
        <button type="button" className="btn primary" disabled={!sheets || !!busy} onClick={() => setDlg('print')}><Icon name="printer" size={18} /> {t('pcPrint')}</button>
        <button type="button" className="btn" disabled={!sheets || !!busy} onClick={() => setDlg('pdf')}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="download" size={18} />} {t('pcPdf')}
        </button>
        <button type="button" className="btn" disabled={!cards.length} onClick={() => setStudy(true)}><Icon name="eye" size={18} /> {t('pcStudy')}</button>
      </div>
      {busy && !dlg && <p className="muted pc-busy">{busy}</p>}
      {err && <p className="ed-warn" role="alert">{err}</p>}
      {info && <p className="pc-note"><Icon name="info" size={15} /> {info}</p>}
      {geo.err && <p className="ed-warn" role="alert">{t(geoErr[geo.err])}</p>}
      {s.bind === 'fold' && !n && <p className="ed-warn" role="alert">{t('pcFoldNone')}</p>}
      {foldOdd && n > 0 && <p className="ed-warn" role="alert">{t('pcFoldOdd')}</p>}
      {stats.over > 0 && <p className="ed-warn pc-overmsg" role="alert">{t('pcOverMsg', { n: stats.over })}</p>}
      {flowR?.capped && <p className="ed-warn" role="alert">{t('pcCapped', { n: MAX_SHEETS })}</p>}
      {saving && (
        <p className="pc-saving"><Icon name="magic" size={16} /> {t('pcShrinkSaved', { p: saving.pct, a: saving.before, b: saving.after })}</p>
      )}
      {sheets > 0 && <p className="pc-banner"><Icon name="info" size={15} /> <span>{bindHint(s, sheets, t)} {t('pcScaleNote')}</span></p>}
      {sheets > 0 && (
        <div className="pc-viewbar">
          {backPages(s) && (
            <Seg val={view} opts={[{ v: 'both', l: t('pcViewBoth') }, { v: 'fronts', l: t('pcViewF') }, { v: 'backs', l: t('pcViewB') }]} set={setView} label={t('pcView')} />
          )}
          {backPages(s) && (
            <button type="button" className={`btn small pc-thrubtn${s.through ? ' on' : ''}`} aria-pressed={s.through} title={t('pcThroughHint')} onClick={() => up({ through: !s.through })}>{t('pcThroughBtn')}</button>
          )}
          <div className="pc-zoom" role="group" aria-label={t('pcZoom')}>
            <button type="button" className="btn small" aria-label={t('pcZoomOut')} title={t('pcZoomOut')} onClick={() => setZ(curK - 0.1)}>−</button>
            <span className="pc-zval">{Math.round(curK * 100)}%</span>
            <button type="button" className="btn small" aria-label={t('pcZoomIn')} title={t('pcZoomIn')} onClick={() => setZ(curK + 0.1)}>+</button>
            <button type="button" className={`btn small${zoom === 'fit' ? ' on' : ''}`} onClick={() => setZoom('fit')}>{t('pcFit')}</button>
            <button type="button" className={`btn small${zoom === 1 ? ' on' : ''}`} onClick={() => setZoom(1)}>{t('pcActual')}</button>
          </div>
        </div>
      )}
      <div className={`pc-sheets${kz ? ' zoomed' : ''}`} ref={sheetsRef}>
        {sheets ? Array.from({ length: sheets }, (_, i) => (
          <div className={`pc-pair${showF && showB && pw > 560 ? ' two' : ''}`} key={i}>
            <div className={showF ? 'pc-pg' : 'pc-pg pc-hide'}>
              <Scaled W={geo.W} H={geo.H} k={kz} width={fitW(showB)} cap={capF(i)} sub={gridSub}>
                <Sheet s={s} geo={geo} chits={chits} sheet={i} side="f" faces={faces} label={labelFor(i)} through={s.through} overT={t('pcOverChit')} screen />
              </Scaled>
            </div>
            {backPages(s) && (
              <div className={showB ? 'pc-pg' : 'pc-pg pc-hide'}>
                <Scaled W={geo.W} H={geo.H} k={kz} width={fitW(showF)} cap={capB(i)} sub={gridSub}>
                  <Sheet s={s} geo={geo} chits={chits} sheet={i} side="b" faces={faces} label={labelFor(i)} through={s.through} overT={t('pcOverChit')} screen />
                </Scaled>
              </div>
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
      {sheets > 0 && <p className="pc-stagefoot muted">{t('pcFoot', { s: stats.paper, u: stats.faces, t: stats.total })}</p>}
    </div>
  )

  const glyph = (p: Partial<Settings>) => {
    const c = p.cols ?? 4, r = p.rows ?? 2
    const land = !!p.land, sq = p.paper === 'custom'
    return (
      <span className="pc-pglyph" style={{ width: sq ? 26 : land ? 34 : 24, height: sq ? 26 : land ? 24 : 34, gridTemplateColumns: `repeat(${c}, 1fr)`, gridTemplateRows: `repeat(${r}, 1fr)` }} aria-hidden="true">
        {Array.from({ length: c * r }, (_, k) => <i key={k} className={p.bind === 'fold' && k % 2 ? 'b' : ''} />)}
      </span>
    )
  }

  const setPane = (
    <div className="card pc-pane pc-set">
      <Sec title={t('pcSecPresets')} sum={t('pcGridSum', { c: geo.cols, r: geo.rows })}>
        <p className="pc-hint pc-lead">{t('pcPresetsLead')}</p>
        <div className="pc-presets">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="pc-preset" onClick={() => up(p.s)}>
              {glyph(p.s)}
              <span><b>{t(`pcPre_${p.id}` as Key)}</b><small>{t(`pcPre_${p.id}_d` as Key)}</small></span>
            </button>
          ))}
        </div>
      </Sec>

      <Sec title={t('pcSecPaper')} sum={t('pcChitSum', { w: geo.cw.toFixed(1), h: geo.ch.toFixed(1) })} open>
        <div className="pc-2">
          <label className="field pc-font">
            <span>{t('pcPaper')}</span>
            <select value={s.paper} onChange={(e) => up({ paper: e.target.value as Paper })}>
              {papers.map((p) => <option key={p.v} value={p.v}>{p.l}</option>)}
            </select>
          </label>
          <label className="field pc-font">
            <span>{t('mmOrient')}</span>
            <select value={s.land ? '1' : '0'} onChange={(e) => up({ land: e.target.value === '1' })}>
              <option value="0">{t('mmPortrait')}</option>
              <option value="1">{t('mmLandscape')}</option>
            </select>
          </label>
        </div>
        {s.paper === 'custom' && (
          <div className="pc-2">
            <Num label={t('pcWidth')} value={s.pw} min={20} max={1000} step={0.5} unit="mm" set={(v) => up({ pw: v })} />
            <Num label={t('pcHeight')} value={s.ph} min={20} max={1000} step={0.5} unit="mm" set={(v) => up({ ph: v })} />
          </div>
        )}
        <h4>{t('pcGrid')}</h4>
        <Seg val={s.gridBy} opts={[{ v: 'count', l: t('pcByCount') }, { v: 'size', l: t('pcBySize') }]} set={(v) => up({ gridBy: v })} label={t('pcGrid')} />
        {s.gridBy === 'count' ? (
          <>
            <Range label={t('mmCols')} value={s.cols} min={1} max={12} set={(v) => up({ cols: v })} show={String(s.cols)} />
            <Range label={t('mmRows')} value={s.rows} min={1} max={16} set={(v) => up({ rows: v })} show={String(s.rows)} />
          </>
        ) : (
          <div className="pc-2">
            <Num label={t('pcChitW')} value={s.cw} min={10} max={500} step={0.5} unit="mm" set={(v) => up({ cw: v })} />
            <Num label={t('pcChitH')} value={s.ch} min={10} max={800} step={0.5} unit="mm" set={(v) => up({ ch: v })} />
          </div>
        )}
        <small className="pc-hint">{t('pcGridInfo', { n, c: geo.cols, r: geo.rows, w: geo.cw.toFixed(1), h: geo.ch.toFixed(1) })}</small>
        <Range label={t('pcGx')} value={s.gx} min={0} max={15} step={0.5} set={(v) => up({ gx: v })} show={mm(s.gx)} />
        <Range label={t('pcGy')} value={s.gy} min={0} max={15} step={0.5} set={(v) => up({ gy: v })} show={mm(s.gy)} />
        <small className="pc-hint">{t(s.gx === 0 && s.gy === 0 ? 'pcGutNone' : 'pcGutSome')}</small>
        <Range label={t('pcPad')} value={s.pad} min={0} max={8} step={0.5} set={(v) => up({ pad: v })} show={mm(s.pad)} />
        <h4>{t('pcMargins')}</h4>
        <Toggle on={s.m1} set={(v) => up(v ? { m1: true, margin: Math.min(mg.t, mg.r, mg.b, mg.l) } : { m1: false, mt: s.margin, mr: s.margin, mb: s.margin, ml: s.margin })} label={t('pcEdgesSame')} />
        {s.m1 ? (
          <Range label={t('pcMargin')} value={s.margin} min={0} max={25} step={0.5} set={(v) => up({ margin: v })} show={mm(s.margin)} />
        ) : (
          <div className="pc-4">
            <Num label={t('pcTop')} value={s.mt} min={0} max={60} step={0.5} unit="mm" set={(v) => up({ mt: v })} />
            <Num label={t('pcBottom')} value={s.mb} min={0} max={60} step={0.5} unit="mm" set={(v) => up({ mb: v })} />
            <Num label={t('pcLeftM')} value={s.ml} min={0} max={60} step={0.5} unit="mm" set={(v) => up({ ml: v })} />
            <Num label={t('pcRightM')} value={s.mr} min={0} max={60} step={0.5} unit="mm" set={(v) => up({ mr: v })} />
          </div>
        )}
        {minM < 5 && <small className="pc-hint pc-warnhint">{t('pcEdgeWarn')}</small>}
        <h4>{t('pcReadOrder')}</h4>
        <Seg val={s.read} opts={[{ v: 'rows', l: t('pcReadRows') }, { v: 'cols', l: t('pcReadCols') }]} set={(v) => up({ read: v })} label={t('pcReadOrder')} />
      </Sec>

      <Sec title={t('pcSecText')} sum={t('mmPt', { v: s.size })} open>
        <label className="field pc-font">
          <span>{t('pcTypeface')}</span>
          <select value={s.font} onChange={(e) => up({ font: e.target.value as FontId })}>
            {fonts.map((f) => <option key={f.v} value={f.v}>{t(f.l)}</option>)}
          </select>
        </label>
        <small className="pc-hint">{t(fonts.find((f) => f.v === s.font)!.d)}</small>
        <Range label={t('pcBase')} value={s.size} min={3} max={18} step={0.5} set={(v) => up({ size: v })} show={t('mmPt', { v: s.size })} />
        <Range label={t('pcLh')} value={s.lh} min={0.9} max={2} step={0.01} set={(v) => up({ lh: v })} show={`${s.lh.toFixed(2)}×`} />
        <Range label={t('pcLs')} value={s.ls} min={-0.05} max={0.15} step={0.005} set={(v) => up({ ls: v })} show={`${s.ls.toFixed(3)} em`} />
        <Range label={t('pcPgap')} value={s.pgap} min={0} max={1.5} step={0.05} set={(v) => up({ pgap: v })} show={`${s.pgap.toFixed(2)} em`} />
        <h4>{t('pcAlign')}</h4>
        <Seg val={s.align} opts={[{ v: 'left', l: t('pcLeft') }, { v: 'justify', l: t('pcJustify') }]} set={(v) => up({ align: v })} label={t('pcAlign')} />
        <Toggle on={s.hyph} set={(v) => up({ hyph: v })} label={t('pcHyph')} hint={t('pcHyphHint')} />
        <Meter v={leg.score} tone={legTone} label={t(`pcLeg${leg.level}` as Key)} side={t('pcXh', { v: leg.xh.toFixed(2) })} note={leg.crowd && leg.level < 4 ? t('pcLegCrowd') : t(`pcLeg${leg.level}N` as Key)} />
      </Sec>

      <Sec title={t('pcSecSides')} sum={binds.find((b) => b.v === s.bind)!.l} open>
        <h4>{t('pcBind')}</h4>
        <Seg val={s.bind} opts={binds} set={(v) => up({ bind: v })} label={t('pcBind')} />
        <small className="pc-hint">{t(bindH[s.bind])}</small>
        {foldOdd && <small className="pc-hint pc-warnhint">{t(n ? 'pcFoldOdd' : 'pcFoldNone')}</small>}
        {backPages(s) && (
          <>
            <h4>{t('pcFlip')}</h4>
            <Seg val={s.flip} opts={[{ v: 'long', l: t('pcFlipLong') }, { v: 'short', l: t('pcFlipShort') }]} set={(v) => up({ flip: v })} label={t('pcFlipQ')} />
            <small className="pc-hint">{t(mirrorsAcross(s) ? 'pcMirrorLR' : 'pcMirrorTB')}</small>
            <Toggle on={s.rot} set={(v) => up({ rot: v })} label={t('pcRot')} hint={t('pcRotHint')} />
          </>
        )}
        {two && (
          <>
            <Toggle on={s.turn} set={(v) => up({ turn: v })} label={t('pcTurn')} hint={backPages(s) && !mirrorsAcross(s) ? t('pcTurnAlready') : t('pcTurnHint')} />
            <h4>{t('pcFill')}</h4>
            <Seg val={s.order} opts={[{ v: 'pair', l: t('pcFillPair') }, { v: 'fronts', l: t('pcFillFronts') }]} set={(v) => up({ order: v })} label={t('pcFill')} />
            <small className="pc-hint">{t(s.order === 'pair' ? 'pcFillPairHint' : 'pcFillFrontsHint')}</small>
          </>
        )}
        {backPages(s) && <Toggle on={s.through} set={(v) => up({ through: v })} label={t('pcThrough')} hint={t('pcThroughHint')} />}
      </Sec>

      <Sec title={t('pcSecCut')}>
        <h4>{t('pcCut')}</h4>
        <Seg val={s.cut} opts={cuts} set={(v) => up({ cut: v })} label={t('pcCut')} />
        <Toggle on={s.ticks} set={(v) => up({ ticks: v })} label={t('pcTicks')} hint={t('pcTicksHint')} />
        <Toggle on={s.nums} set={(v) => up({ nums: v })} label={t('pcNums')} hint={t('pcNumsHint')} />
        <Toggle on={s.outline} set={(v) => up({ outline: v })} label={t('pcOutline')} hint={t('pcOutlineHint')} />
        <Toggle on={s.ink} set={(v) => up({ ink: v })} label={t('pcInk')} hint={t('pcInkHint')} />
      </Sec>

      <Sec title={t('pcSecShrink')} sum={saving ? t('pcShrinkSum', { p: saving.pct }) : undefined}>
        <p className="pc-hint pc-lead">{t('pcShrinkLead')}</p>
        <Toggle on={s.shrink.sym} set={(v) => upShrink({ sym: v })} label={t('pcShSym')} hint={t('pcShSymHint')} />
        <Toggle on={s.shrink.abbr} set={(v) => upShrink({ abbr: v })} label={t('pcShAbbr')} hint={t('pcShAbbrHint')} />
        <Toggle on={s.shrink.script} set={(v) => upShrink({ script: v })} label={t('pcShScript')} hint={t('pcShScriptHint')} />
        <Toggle on={s.shrink.filler} set={(v) => upShrink({ filler: v })} label={t('pcShFiller')} hint={t('pcShFillerHint')} />
        <Toggle on={s.shrink.vowels} set={(v) => upShrink({ vowels: v })} label={t('pcShVowels')} hint={t('pcShVowelsHint')} />
        {saving && <p className="pc-saving">{t('pcShrinkSaved2', { p: saving.pct, a: saving.sb, b: saving.sa })}</p>}
        <button type="button" className="btn" disabled={!anyShrink(s.shrink) || !hasText} onClick={rewrite}><Icon name="textedit" size={17} /> {t('pcRewrite')}</button>
        <small className="pc-hint">{t('pcRewriteHint')}</small>
        {undo && undo.id === doc.id && <button type="button" className="btn ghost small" onClick={undoRewrite}><Icon name="undo" size={16} /> {t('pcUndoRewrite')}</button>}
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
      {dlg && (
        <>
          <PrintBox s={s} sheets={sheets} n={n} mode={dlg} busy={busy} onClose={() => setDlg(null)} onGo={onGo} t={t} />
          <div className="pc-off" ref={calRef} aria-hidden="true">
            <Sheet s={s} geo={geo} chits={chits} sheet={0} side="f" faces={calFaces(s, chits, geo, t)} label={labelFor(0)} overT="" />
            {backPages(s) && <Sheet s={s} geo={geo} chits={chits} sheet={0} side="b" faces={calFaces(s, chits, geo, t)} label={labelFor(0)} overT="" />}
          </div>
        </>
      )}
      {intro && (
        <Modal label={t('pcIntroT')} onClose={closeIntro}>
          <h3 className="pc-dlg-h">{t('pcIntroT')}</h3>
          <p>{t('pcIntro1')}</p>
          <p>{t('pcIntro2')}</p>
          <p className="pc-dlg-honest">{t('pcIntro3')}</p>
          <div className="pc-dlg-acts">
            <button type="button" className="btn" onClick={() => { closeIntro(); setStudy(true) }} disabled={!cards.length}><Icon name="eye" size={18} /> {t('pcStudy')}</button>
            <button type="button" className="btn primary" onClick={closeIntro}>{t('pcIntroOk')}</button>
          </div>
        </Modal>
      )}
      <input ref={importer} type="file" accept="application/json,.json" hidden onChange={(e) => { void importDoc(e.target.files?.[0]); e.target.value = '' }} />
    </section>
  )
}

