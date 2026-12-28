/**
 * Text → printer bytes. Thermal printers don't speak UTF-8: they use a single-byte code
 * page selected with `ESC t n`. PC850 covers Spanish; `sin_acentos` is the fallback for
 * models without it (transliterates "Ñandú" → "Nandu").
 */

export const PAGINAS_CODIGOS = ['pc850', 'sin_acentos'] as const
export type PaginaCodigos = (typeof PAGINAS_CODIGOS)[number]

/** `ESC t n` value for each page (Epson numbering; most clones follow it). */
export const ESC_T: Record<PaginaCodigos, number> = { pc850: 2, sin_acentos: 0 }

/** Non-ASCII characters we print, mapped to PC850. */
const PC850: Record<string, number> = {
  á: 0xa0,
  é: 0x82,
  í: 0xa1,
  ó: 0xa2,
  ú: 0xa3,
  ñ: 0xa4,
  Ñ: 0xa5,
  ü: 0x81,
  Ü: 0x9a,
  Á: 0xb5,
  É: 0x90,
  Í: 0xd6,
  Ó: 0xe0,
  Ú: 0xe9,
  '¿': 0xa8,
  '¡': 0xad,
  '°': 0xf8,
  º: 0xa7,
  ª: 0xa6,
}

/** Characters with a safe ASCII replacement in any page. */
const REEMPLAZOS: Record<string, string> = {
  ' ': ' ', // NBSP (Intl currency formatting)
  ' ': ' ',
  '–': '-',
  '—': '-',
  '−': '-',
  '·': '-', // middle dot: not in PC850, printed as "?" otherwise
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'",
  '…': '...',
  '×': 'x',
  '€': 'EUR',
  '¿': '',
  '¡': '',
  '°': 'o',
  º: 'o',
  ª: 'a',
}

/** Plain ASCII version: strips diacritics, replaces what it can, `?` otherwise. */
export function aAscii(texto: string): string {
  let out = ''
  for (const ch of texto.normalize('NFC')) {
    if (ch.charCodeAt(0) < 0x80) out += ch
    else if (ch in REEMPLAZOS) out += REEMPLAZOS[ch]
    else {
      const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '')
      out += /^[\x20-\x7e]+$/.test(base) ? base : '?'
    }
  }
  return out
}

export function codificar(texto: string, pagina: PaginaCodigos): number[] {
  const bytes: number[] = []
  for (const ch of texto.normalize('NFC')) {
    const code = ch.charCodeAt(0)
    if (code < 0x80) {
      bytes.push(code)
      continue
    }
    const pc850 = pagina === 'pc850' ? PC850[ch] : undefined
    if (pc850 !== undefined) {
      bytes.push(pc850)
      continue
    }
    for (const c of aAscii(ch)) bytes.push(c.charCodeAt(0))
  }
  return bytes
}

/**
 * Visible length on paper: one column per character (combining marks don't count).
 * Used to pad/align columns before encoding.
 */
export const largo = (texto: string) => [...texto.normalize('NFC')].length
