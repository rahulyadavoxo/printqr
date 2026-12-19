/**
 * Parchi flow: pours the blocks into chit faces one after another. Each face is filled in a hidden measuring box
 * that has exactly the chit's text width and the same type settings as the printed chit, so what fits here fits on
 * paper. A paragraph that runs past the bottom is cut between words and carries on in the next face.
 */
import { FONTS, Geo, Settings, Side, Slot, perSheet, slotAt } from './parchiLayout'
import type { Block } from './parchiText'
import { wordCount } from './parchiText'

export type Face = { sheet: number; cell: number; side: Side; html: string; fill: number; over: boolean; words: number }
/** `src` maps an editor block (its index among the editor's top-level children) to the first face it lands on. */
export type Flow = { faces: Face[]; sheets: number; capped: boolean; src: Map<number, Slot> }

/** Most sheets Parchi lays out (keeps a pasted book from freezing the phone). */
export const MAX_SHEETS = 120

/** Type settings as CSS variables, shared by the measuring box, the preview, print and study cards. */
export function typeVars(s: Settings): Record<string, string> {
  return {
    '--pc-font': FONTS[s.font],
    '--pc-size': `${s.size}pt`,
    '--pc-lh': String(s.lh),
    '--pc-ls': `${s.ls}em`,
    '--pc-pg': `${s.pgap}em`,
    '--pc-al': s.align,
    '--pc-hy': s.hyph ? 'auto' : 'manual',
    '--pc-ink': s.ink ? '#5a5a5a' : '#000',
    '--pc-hl': s.ink ? '#fff4b8' : '#ffe14d'
  }
}

const BULLETS = ['•', '◦', '▪', '–']

function makeEl(b: Block): HTMLElement {
  const el = makeEl0(b)
  if (b.src != null) el.dataset.src = String(b.src)
  return el
}

function makeEl0(b: Block): HTMLElement {
  let el: HTMLElement
  if (b.kind === 'hr') { el = document.createElement('hr'); return el }
  if (b.kind === 'li') {
    el = document.createElement('div')
    el.className = 'pc-li'
    const lvl = b.lvl || 1
    el.style.setProperty('--lv', String(lvl))
    el.innerHTML = b.html
    // the marker is a real element (not ::before) so the PDF painter sees it; only the first piece of a split item keeps it
    const m = document.createElement('span')
    m.className = 'pc-m'
    m.textContent = b.list === 'ol' ? `${b.n ?? 1}.` : BULLETS[(lvl - 1) % BULLETS.length]
    el.prepend(m)
    return el
  }
  el = document.createElement(b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3' ? b.kind : 'p')
  el.innerHTML = b.html
  return el
}

/** Ends of the words inside an element, in reading order. */
function wordEnds(el: HTMLElement): { node: Text; end: number }[] {
  const out: { node: Text; end: number }[] = []
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = tw.nextNode() as Text | null; n; n = tw.nextNode() as Text | null) {
    if (n.parentElement?.classList.contains('pc-m')) continue
    const re = /\S+/g
    let m: RegExpExecArray | null
    while ((m = re.exec(n.nodeValue || ''))) out.push({ node: n, end: m.index + m[0].length })
  }
  return out
}

function piece(el: HTMLElement, from: [Node, number] | null, to: [Node, number] | null): HTMLElement {
  const r = document.createRange()
  if (from) r.setStart(from[0], from[1]); else r.setStart(el, 0)
  if (to) r.setEnd(to[0], to[1]); else r.setEnd(el, el.childNodes.length)
  const out = el.cloneNode(false) as HTMLElement
  out.appendChild(r.cloneContents())
  return out
}

/** `n` is the number of chits on a sheet. */
export function flow(blocks: Block[], s: Settings, geo: Geo, n: number, host: HTMLElement): Flow {
  const per = perSheet(s, n)
  const limit = MAX_SHEETS * per
  const ihPx = (geo.ih / 25.4) * 96
  host.style.width = `${geo.iw}mm`
  host.setAttribute('lang', 'en')
  Object.entries(typeVars(s)).forEach(([k, v]) => host.style.setProperty(k, v))
  host.innerHTML = ''

  const faces: Face[] = []
  let k = 0
  let over = false
  let capped = false
  const top = () => host.getBoundingClientRect().top
  const used = () => host.childElementCount > 0
  const height = () => {
    const last = host.lastElementChild
    return last ? last.getBoundingClientRect().bottom - top() : 0
  }
  const fits = () => height() <= ihPx + 0.5
  const words = () => {
    let t = ''
    const tw = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
    for (let x = tw.nextNode(); x; x = tw.nextNode()) if (!x.parentElement?.classList.contains('pc-m')) t += ` ${x.nodeValue}`
    return wordCount(t)
  }
  const src = new Map<number, Slot>()
  const close = () => {
    if (used()) {
      const sl = slotAt(k, s, n)
      host.querySelectorAll<HTMLElement>(':scope > [data-src]').forEach((e) => {
        const i = Number(e.dataset.src)
        if (!src.has(i)) src.set(i, sl)
        e.removeAttribute('data-src')
      })
      faces.push({ ...sl, html: host.innerHTML, fill: Math.min(1.5, height() / ihPx), over, words: words() })
    }
    host.innerHTML = ''
    over = false
  }
  const next = () => { close(); k++; if (k >= limit) capped = true }

  /** The longest start of `el` that fits after what is already in the face; `force` takes at least one word. */
  const split = (el: HTMLElement, force: boolean): [HTMLElement, HTMLElement | null] | null => {
    const ends = wordEnds(el)
    if (!ends.length) return null
    let lo = 0, hi = ends.length - 1, best = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const p = piece(el, null, [ends[mid].node, ends[mid].end])
      host.appendChild(p)
      const ok = fits()
      host.removeChild(p)
      if (ok) { best = mid; lo = mid + 1 } else hi = mid - 1
    }
    if (best < 0 && !force) return null
    if (best >= ends.length - 1) return [piece(el, null, [ends[best].node, ends[best].end]), null]
    const at = Math.max(0, best)
    const head = piece(el, null, [ends[at].node, ends[at].end])
    const rest = piece(el, [ends[at].node, ends[at].end], null)
    // the carried part starts without leading spaces or line breaks
    const tw = document.createTreeWalker(rest, NodeFilter.SHOW_TEXT)
    for (let t = tw.nextNode() as Text | null; t; t = tw.nextNode() as Text | null) {
      t.nodeValue = (t.nodeValue || '').replace(/^\s+/, '')
      if (t.nodeValue) break
    }
    while (rest.firstChild && rest.firstChild.nodeName === 'BR') rest.removeChild(rest.firstChild)
    rest.classList.add('pc-cont')
    if (!(rest.textContent || '').trim()) return [head, null]
    return [head, rest]
  }

  let prevBreak = false
  for (const b of blocks) {
    if (capped) break
    if (b.kind === 'chit') {
      if (used() || prevBreak) next()
      prevBreak = true
      continue
    }
    if (b.kind === 'sheet') {
      const sl = slotAt(k, s, n)
      if (used() || k > sl.sheet * per) { close(); k = (sl.sheet + 1) * per; if (k >= limit) capped = true }
      prevBreak = false
      continue
    }
    prevBreak = false
    let el: HTMLElement | null = makeEl(b)
    let guard = 0
    while (el && !capped && guard++ < 5000) {
      host.appendChild(el)
      if (fits()) break
      host.removeChild(el)
      const empty = !used()
      if (b.kind === 'hr') {
        if (empty) { host.appendChild(el); over = true; break }
        next()
        continue
      }
      const sp = split(el, empty)
      if (sp && !sp[1]) { host.appendChild(sp[0]); if (!fits()) { host.removeChild(sp[0]); if (empty) { host.appendChild(sp[0]); over = true; break } next(); continue } break }
      if (sp) {
        host.appendChild(sp[0])
        if (!fits()) over = true
        next()
        el = sp[1]
        continue
      }
      if (empty) {
        // not even one word fits an empty chit: keep it here and flag the chit
        host.appendChild(el)
        over = true
        next()
        el = null
        break
      }
      // a heading left alone at the bottom goes along with its text
      const last = host.lastElementChild
      let carry: Element | null = null
      if (last && /^H[1-3]$/.test(last.tagName) && host.childElementCount > 1) { carry = last; host.removeChild(last) }
      next()
      if (carry) host.appendChild(carry)
    }
  }
  close()
  host.innerHTML = ''
  const sheets = faces.length ? Math.max(...faces.map((f) => f.sheet)) + 1 : 0
  return { faces, sheets, capped, src }
}
