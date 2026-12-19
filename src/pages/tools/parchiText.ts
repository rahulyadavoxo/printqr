/**
 * Parchi text: turns editor or pasted HTML into a flat list of blocks (paragraphs, headings, list items, dividers,
 * chit and sheet breaks) with only the formatting Parchi prints, reads simple markdown from plain text, and the
 * Shrink ray passes that shorten words in the printed copy (the notes themselves are never changed).
 */
import type { Shrink } from './parchiLayout'

export type BlockKind = 'p' | 'h1' | 'h2' | 'h3' | 'li' | 'hr' | 'chit' | 'sheet'
/** `src` is the index of the top-level element of the notes the block came from (for the editor's chit labels). */
export type Block = { kind: BlockKind; html: string; list?: 'ul' | 'ol'; lvl?: number; n?: number; src?: number }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'HR', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'NAV', 'TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'TD', 'TH', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'ADDRESS', 'CENTER'])
const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'CANVAS', 'VIDEO', 'AUDIO', 'IMG', 'PICTURE', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'HEAD', 'META', 'LINK', 'TITLE'])

const isBold = (el: HTMLElement) => /^(bold|bolder|[6-9]00)$/.test(el.style?.fontWeight || '')
const isItalic = (el: HTMLElement) => el.style?.fontStyle === 'italic'
const isUnder = (el: HTMLElement) => /underline/.test(el.style?.textDecoration || el.style?.textDecorationLine || '')
function hasMark(el: HTMLElement) {
  const bg = (el.style?.backgroundColor || '').replace(/\s/g, '')
  return !!bg && bg !== 'transparent' && bg !== 'initial' && bg !== 'inherit' && !/^rgba\(\d+,\d+,\d+,0\)$/.test(bg) && bg !== 'rgb(255,255,255)' && bg !== 'white'
}
/** <font size> 1..7 as the relative sizes Parchi knows: 2 small, 3 normal, 5 large, 6 huge. */
function sizeOf(el: Element): number {
  const v = Number(el.getAttribute('size'))
  if (!v || v === 3) return 0
  if (v <= 2) return 2
  if (v <= 5) return 5
  return 6
}

/** Inline content with only b, i, u, mark, sub, sup, code, font size and br kept. */
function inline(node: Node, out: string[]) {
  if (node.nodeType === 3) { out.push(esc((node.nodeValue || '').replace(/[\u00a0]/g, ' ').replace(/[\r\n\t]+/g, ' '))); return }
  if (node.nodeType !== 1) return
  const el = node as HTMLElement
  const tag = el.tagName
  if (DROP_TAGS.has(tag)) return
  if (tag === 'BR') { out.push('<br>'); return }
  let open = '', close = ''
  const wrap = (t: string) => { open += `<${t}>`; close = `</${t}>` + close }
  // Google Docs wraps a whole paste in <b style="font-weight:normal">
  const plain = /^(normal|[1-5]00)$/.test(el.style?.fontWeight || '')
  if ((tag === 'B' || tag === 'STRONG') && !plain) wrap('b')
  else if (tag !== 'B' && tag !== 'STRONG' && isBold(el)) wrap('b')
  if (tag === 'I' || tag === 'EM' || tag === 'CITE' || tag === 'VAR' || isItalic(el)) wrap('i')
  if (tag === 'U' || tag === 'INS' || isUnder(el)) wrap('u')
  if (tag === 'MARK' || hasMark(el)) wrap('mark')
  if (tag === 'SUB') wrap('sub')
  if (tag === 'SUP') wrap('sup')
  if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP' || tag === 'TT') wrap('code')
  if (tag === 'FONT') { const z = sizeOf(el); if (z) { open += `<font size="${z}">`; close = '</font>' + close } }
  if (tag === 'SPAN' && el.classList.contains('pc-sz')) { const z = Number(el.dataset.z); if (z) { open += `<font size="${z}">`; close = '</font>' + close } }
  out.push(open)
  el.childNodes.forEach((c) => inline(c, out))
  out.push(close)
}

const blank = (html: string) => !html.replace(/<br>|<\/?(b|i|u|mark|sub|sup|code|font)[^>]*>/g, '').trim()

/** Flattens any HTML into Parchi blocks. Ordered list items get their numbers. */
export function toBlocks(root: Node): Block[] {
  const out: Block[] = []
  let buf: string[] = []
  let cur = 0, bufSrc = 0
  const flush = (kind: BlockKind = 'p') => {
    const html = buf.join('').replace(/^(\s|<br>)+|(\s|<br>)+$/g, '')
    buf = []
    if (!blank(html)) out.push({ kind, html, src: bufSrc })
    bufSrc = cur
  }
  const walk = (node: Node, lvl: number, list?: 'ul' | 'ol') => {
    if (node.nodeType !== 1) { if (node.nodeType === 3) inline(node, buf); return }
    const el = node as HTMLElement
    const tag = el.tagName
    if (DROP_TAGS.has(tag)) return
    if (!BLOCK_TAGS.has(tag)) {
      // an inline element that holds blocks (e.g. <b> around paragraphs from Google Docs): look inside
      if (el.querySelector && el.querySelector([...BLOCK_TAGS].join(','))) {
        el.childNodes.forEach((c) => walk(c, lvl, list))
        return
      }
      inline(el, buf)
      return
    }
    flush()
    if (tag === 'HR') {
      out.push({ kind: el.classList.contains('pc-cb') ? 'chit' : el.classList.contains('pc-sb') ? 'sheet' : 'hr', html: '', src: cur })
      return
    }
    if (tag === 'UL' || tag === 'OL') {
      const t = tag === 'OL' ? 'ol' : 'ul'
      const start = Number(el.getAttribute('start')) || 1
      let n = start
      el.childNodes.forEach((c) => {
        if (c.nodeType === 1 && (c as Element).tagName === 'LI') {
          const li = c as HTMLElement
          let first = true
          li.childNodes.forEach((g) => {
            if (g.nodeType === 1 && ((g as Element).tagName === 'UL' || (g as Element).tagName === 'OL')) {
              if (first) { pushLi(t, lvl + 1, t === 'ol' ? n : 0); first = false }
              walk(g, lvl + 1, t)
            } else if (g.nodeType === 1 && BLOCK_TAGS.has((g as Element).tagName)) {
              g.childNodes.forEach((x) => inline(x, buf))
            } else inline(g, buf)
          })
          if (first) pushLi(t, lvl + 1, t === 'ol' ? n : 0)
          n++
        } else walk(c, lvl + 1, t)
      })
      return
    }
    if (tag === 'LI') { el.childNodes.forEach((c) => walk(c, lvl, list)); flush(); return }
    const h = /^H([1-6])$/.exec(tag)
    if (h) {
      el.childNodes.forEach((c) => inline(c, buf))
      flush((['h1', 'h2', 'h3'][Math.min(3, Number(h[1])) - 1]) as BlockKind)
      return
    }
    if (tag === 'TR') {
      // a table row becomes one line, cells joined
      const cells: string[] = []
      el.childNodes.forEach((c) => { const b: string[] = []; inline(c, b); const s = b.join('').trim(); if (s) cells.push(s) })
      buf.push(cells.join(' · '))
      flush()
      return
    }
    el.childNodes.forEach((c) => walk(c, lvl, list))
    flush()
  }
  // lists add their item with the text gathered so far
  const pushLi = (list: 'ul' | 'ol', lvl: number, n: number) => {
    const html = buf.join('').replace(/^(\s|<br>)+|(\s|<br>)+$/g, '')
    buf = []
    out.push({ kind: 'li', html: blank(html) ? '' : html, list, lvl: Math.min(4, Math.max(1, lvl)), n: list === 'ol' ? n : undefined, src: bufSrc })
    bufSrc = cur
  }
  root.childNodes.forEach((c, i) => { cur = i; if (!buf.length) bufSrc = i; walk(c, 0) })
  flush()
  return out.filter((b) => b.kind !== 'li' || b.html)
}

/** Blocks back into clean editor HTML (lists grouped again). */
export function blocksToHtml(blocks: Block[]): string {
  let html = ''
  const stack: { t: 'ul' | 'ol'; lvl: number }[] = []
  const closeTo = (lvl: number) => { while (stack.length && stack[stack.length - 1].lvl > lvl) html += `</li></${stack.pop()!.t}>` }
  for (const b of blocks) {
    if (b.kind === 'li') {
      const lvl = b.lvl || 1
      closeTo(lvl)
      const top = stack[stack.length - 1]
      if (top && top.lvl === lvl && top.t !== b.list) { html += `</li></${stack.pop()!.t}>` }
      const cur = stack[stack.length - 1]
      if (cur && cur.lvl === lvl) html += '</li>'
      else {
        while ((stack[stack.length - 1]?.lvl || 0) < lvl) {
          const t = b.list || 'ul'
          const d = (stack[stack.length - 1]?.lvl || 0) + 1
          html += `<${t}>`
          stack.push({ t, lvl: d })
          if (d < lvl) html += '<li>'
        }
      }
      html += `<li>${b.html}`
      continue
    }
    closeTo(0)
    if (b.kind === 'hr') html += '<hr>'
    else if (b.kind === 'chit') html += '<hr class="pc-cb">'
    else if (b.kind === 'sheet') html += '<hr class="pc-sb">'
    else html += `<${b.kind}>${b.html}</${b.kind}>`
  }
  closeTo(0)
  return html
}

/** Any HTML (pasted, imported, saved) cleaned to what the editor keeps. */
export function cleanHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  return blocksToHtml(toBlocks(doc.body))
}

/** Simple markdown in plain text: # headings, - and 1. lists, ---, **bold**, *italic*, __underline__, ==highlight==, `code`. */
export function markdownToHtml(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  const fmt = (s: string) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/__(.+?)__/g, '<u>$1</u>')
    .replace(/==(.+?)==/g, '<mark>$1</mark>')
    .replace(/(^|[\s(])\*(?!\s)(.+?)(?<!\s)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
    .replace(/(^|[\s(])_(?!\s)(.+?)(?<!\s)_(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
  for (const raw of lines) {
    const ln = raw.replace(/\s+$/, '')
    if (!ln.trim()) continue
    const ind = (/^\s*/.exec(ln)?.[0].replace(/\t/g, '  ').length || 0)
    const lvl = 1 + Math.min(3, Math.floor(ind / 2))
    const s = ln.trim()
    let m: RegExpExecArray | null
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(s)) blocks.push({ kind: 'hr', html: '' })
    else if ((m = /^(#{1,6})\s+(.*)$/.exec(s))) blocks.push({ kind: (['h1', 'h2', 'h3'][Math.min(3, m[1].length) - 1]) as BlockKind, html: fmt(m[2]) })
    else if ((m = /^[-*•–]\s+(.*)$/.exec(s))) blocks.push({ kind: 'li', list: 'ul', lvl, html: fmt(m[1]) })
    else if ((m = /^(\d+)[.)]\s+(.*)$/.exec(s))) blocks.push({ kind: 'li', list: 'ol', lvl, n: Number(m[1]), html: fmt(m[2]) })
    else blocks.push({ kind: 'p', html: fmt(s) })
  }
  return blocksToHtml(blocks)
}

/* ------------------------------------------------------------------ Shrink ray */

type Rule = [RegExp, string]
const w = (words: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${words})(?![\\p{L}\\p{M}\\p{N}])`, 'giu')

/** Words that become a sign. Longer phrases first. */
const SYMBOLS: [string, string][] = [
  ['is not equal to|not equal to|is unequal to', '≠'],
  ['is greater than or equal to|greater than or equal to|at least', '≥'],
  ['is less than or equal to|less than or equal to|at most', '≤'],
  ['is greater than|greater than|more than', '>'],
  ['is less than|less than|fewer than', '<'],
  ['is equal to|equal to|equals', '='],
  ['is proportional to|proportional to|varies as', '∝'],
  ['leads to|results in|gives rise to|produces|converts to|changes to|becomes', '→'],
  ['therefore|hence|thus', '∴'],
  ['because|as a result of', '∵'],
  ['approximately|roughly', '≈'],
  ['increases|increased|increasing|increase', '↑'],
  ['decreases|decreased|decreasing|decrease', '↓'],
  ['change in', 'Δ'],
  ['infinity', '∞'],
  ['degrees|degree', '°'],
  ['per cent|percent|percentage', '%'],
  ['without', 'w/o'],
  ['with', 'w/'],
  ['and', '&'],
  ['plus', '+'],
  ['minus', '−'],
  ['multiplied by', '×'],
  ['divided by', '÷'],
  ['square root of|root of', '√'],
  ['sum of', 'Σ'],
  ['number of', '#'],
  ['for all|for every', '∀'],
  ['there exists', '∃'],
  ['belongs to|is an element of', '∈'],
  ['और|एवं|तथा', '&'],
  ['इसलिए|अतः', '∴'],
  ['क्योंकि', '∵'],
  ['प्रतिशत', '%'],
  ['बराबर', '='],
  ['बढ़ता है|बढ़ती है|बढ़ते हैं', '↑'],
  ['घटता है|घटती है|घटते हैं', '↓']
]

/** Long words and their short forms (common in Indian exam notes). */
const ABBR: [string, string][] = [
  ['with respect to', 'wrt'], ['for example', 'eg'], ['such as', 'eg'], ['that is', 'ie'], ['and so on', 'etc'],
  ['as soon as possible', 'asap'], ['in other words', 'ie'], ['compared to|compared with', 'vs'], ['versus', 'vs'],
  ['because', 'b/c'], ['between', 'b/w'], ['without', 'w/o'], ['within', 'w/in'],
  ['government', 'govt'], ['governments', 'govts'], ['equation', 'eqn'], ['equations', 'eqns'],
  ['information', 'info'], ['example', 'eg'], ['examples', 'egs'], ['important', 'imp'], ['importance', 'imp'],
  ['approximately', 'approx'], ['maximum', 'max'], ['minimum', 'min'], ['temperature', 'temp'], ['pressure', 'pr.'],
  ['velocity', 'vel'], ['acceleration', 'accel'], ['reaction', 'rxn'], ['reactions', 'rxns'], ['solution', 'soln'],
  ['function', 'fn'], ['functions', 'fns'], ['definition', 'defn'], ['department', 'dept'], ['management', 'mgmt'],
  ['development', 'devt'], ['international', 'intl'], ['national', 'natl'], ['century', 'c.'], ['centuries', 'cc.'],
  ['years', 'yrs'], ['year', 'yr'], ['months', 'mos'], ['month', 'mo'], ['hours', 'hrs'], ['hour', 'hr'],
  ['minutes', 'mins'], ['seconds', 'secs'], ['kilograms|kilogram', 'kg'], ['kilometres|kilometers|kilometre|kilometer', 'km'],
  ['centimetres|centimeters|centimetre|centimeter', 'cm'], ['millimetres|millimeters|millimetre|millimeter', 'mm'],
  ['metres|meters|metre|meter', 'm'], ['quantity', 'qty'], ['average', 'avg'], ['standard', 'std'], ['question', 'qn'],
  ['questions', 'qns'], ['answer', 'ans'], ['including', 'incl'], ['especially', 'esp'], ['regarding', 're'],
  ['constitution', 'const'], ['parliament', 'parl'], ['article', 'art'], ['articles', 'arts'], ['amendment', 'amdt'],
  ['president', 'pres'], ['minister', 'mntr'], ['committee', 'cttee'], ['association', 'assn'],
  ['organisation|organization', 'org'], ['environment', 'envt'], ['population', 'popn'], ['production', 'prodn'],
  ['economy', 'econ'], ['economic', 'econ'], ['agriculture', 'agri'], ['education', 'edu'], ['history', 'hist'],
  ['geography', 'geog'], ['chemistry', 'chem'], ['physics', 'phys'], ['mathematics', 'maths'], ['biology', 'bio'],
  ['electricity', 'elec'], ['electric', 'elec'], ['magnetic', 'mag'], ['frequency', 'freq'], ['concentration', 'conc'],
  ['molecule', 'molec'], ['molecules', 'molecs'], ['oxidation', 'oxdn'], ['reduction', 'redn'], ['respectively', 'resp'],
  ['different', 'diff'], ['difference', 'diff'], ['something', 'sth'], ['someone|somebody', 'sb'], ['necessary', 'nec'],
  ['independent', 'indep'], ['independence', 'indep'], ['distance', 'dist'], ['direction', 'dirn'], ['position', 'posn'],
  ['condition', 'condn'], ['conditions', 'condns'], ['continued', 'contd'], ['account', 'a/c'], ['approval', 'apprvl'],
  ['district', 'distt'], ['village', 'vill'], ['company', 'co'], ['limited', 'ltd'], ['private', 'pvt'],
  ['तथा अन्य|इत्यादि', 'आदि'], ['उदाहरण के लिए|उदाहरणार्थ', 'उदा.'], ['सरकार', 'सर.'], ['अनुच्छेद', 'अनु.'], ['प्रधानमंत्री', 'PM'], ['राष्ट्रपति', 'रा.प.']
]

/** Words a reader can do without. */
const FILLER = 'the|an|very|really|quite|just|basically|actually|simply|rather|somewhat|certainly|definitely|literally|of course|in fact|it is important to note that|note that|it should be noted that|kind of|sort of|that is to say'
const FILLER_SWAP: [string, string][] = [['in order to', 'to'], ['due to the fact that', 'because'], ['in spite of the fact that', 'although'], ['at this point in time', 'now'], ['a large number of', 'many'], ['the majority of', 'most'], ['in the event that', 'if'], ['with regard to|with reference to', 'about'], ['is able to|are able to', 'can'], ['has to|have to', 'must']]

const SUB: Record<string, string> = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '(': '₍', ')': '₎' }
const SUP: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', x: 'ˣ', y: 'ʸ', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', k: 'ᵏ', m: 'ᵐ', t: 'ᵗ' }

const keepCase = (from: string, to: string) => (/^\p{Lu}/u.test(from) && /^\p{Ll}/u.test(to) ? to[0].toUpperCase() + to.slice(1) : to)
const ruleSet = (list: [string, string][]): Rule[] => list.map(([a, b]) => [w(a), b])
const SYM_RULES = ruleSet(SYMBOLS)
const ABBR_RULES = ruleSet(ABBR)
const SWAP_RULES = ruleSet(FILLER_SWAP)
const FILLER_RE = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${FILLER})(?![\\p{L}\\p{M}\\p{N})\\].:])\\s*`, 'giu')
/** lower-case "a" only, so vitamin A and option a) stay */
const FILLER_A = /(?<![\p{L}\p{M}\p{N}])a(?![\p{L}\p{M}\p{N})\].:])\s*/gu

/** Chemical formulas (H2O, CO2, C6H12O6) get small digits; x^2, 10^-3, e^(x) get raised ones. */
function scripts(s: string): string {
  s = s.replace(/(?<![\p{L}\p{N}])((?:[A-Z][a-z]?\d*){2,})(?![\p{L}\p{N}])/gu, (m) => (/\d/.test(m) && /[A-Z][a-z]?\d/.test(m) ? m.replace(/([A-Za-z)])(\d+)/g, (_, a: string, d: string) => a + [...d].map((c) => SUB[c]).join('')) : m))
  s = s.replace(/\^\(([0-9+\-−=nixyabckmt ]{1,8})\)/g, (_, e: string) => [...e.replace(/\s/g, '')].map((c) => SUP[c] ?? c).join(''))
  s = s.replace(/\^([+\-−]?[0-9]+|[nixyabckmt])/g, (_, e: string) => [...e].map((c) => SUP[c] ?? c).join(''))
  s = s.replace(/_\{?([0-9]+)\}?/g, (_, e: string) => [...e].map((c) => SUB[c]).join(''))
  return s
}

/** knowledge -> knwldg: keeps the first letter and the shape of the word. Latin words of 4+ letters only. */
function dropVowels(s: string): string {
  return s.replace(/\b[A-Za-z]{4,}\b/g, (m) => {
    if (/^[A-Z]+$/.test(m)) return m // acronyms stay
    const out = m[0] + m.slice(1, -1).replace(/[aeiouAEIOU]/g, '') + m[m.length - 1]
    return out.length >= 2 ? out : m
  })
}

/** One string through the switched-on passes. */
export function shrinkText(s: string, o: Shrink): string {
  if (o.filler) {
    for (const [re, to] of SWAP_RULES) s = s.replace(re, (m) => keepCase(m, to))
    s = s.replace(FILLER_RE, '').replace(FILLER_A, '')
  }
  if (o.sym) for (const [re, to] of SYM_RULES) s = s.replace(re, to)
  if (o.abbr) for (const [re, to] of ABBR_RULES) s = s.replace(re, (m) => keepCase(m, to))
  if (o.script) s = scripts(s)
  if (o.vowels) s = dropVowels(s)
  return s.replace(/ {2,}/g, ' ')
}

export const anyShrink = (o: Shrink) => o.sym || o.abbr || o.script || o.filler || o.vowels

/** Shrinks every text inside block HTML (tags untouched). */
export function shrinkBlocks(blocks: Block[], o: Shrink): Block[] {
  if (!anyShrink(o)) return blocks
  const d = document.createElement('div')
  return blocks.map((b) => {
    if (!b.html) return b
    d.innerHTML = b.html
    const tw = document.createTreeWalker(d, NodeFilter.SHOW_TEXT)
    for (let n = tw.nextNode(); n; n = tw.nextNode()) n.nodeValue = shrinkText(n.nodeValue || '', o)
    return { ...b, html: d.innerHTML }
  })
}

/** Plain text of block HTML (for counting). */
export function textOf(html: string): string {
  return html.replace(/<br>/g, ' ').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

export const wordCount = (s: string) => (s.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’.-]*/gu) || []).length
