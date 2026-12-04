export type TokenKind =
  | 'plain'
  | 'key'
  | 'string'
  | 'number'
  | 'keyword'
  | 'comment'
  | 'type'
  | 'punct'

export interface CodeToken {
  text: string
  kind: TokenKind
}

const JSON_TOKEN_RE =
  /("(?:\\.|[^"\\])*")\s*:|("(?:\\.|[^"\\])*")|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\],:])/g

export function tokenizeJson(source: string): CodeToken[] {
  const tokens: CodeToken[] = []
  let lastIndex = 0

  for (const match of source.matchAll(JSON_TOKEN_RE)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      tokens.push({ text: source.slice(lastIndex, idx), kind: 'plain' })
    }

    if (match[1] !== undefined) {
      tokens.push({ text: match[1], kind: 'key' })
      const colonStart = idx + match[1].length
      tokens.push({ text: source.slice(colonStart, idx + match[0].length), kind: 'punct' })
    } else if (match[2] !== undefined) {
      tokens.push({ text: match[2], kind: 'string' })
    } else if (match[3] !== undefined) {
      tokens.push({ text: match[3], kind: 'keyword' })
    } else if (match[4] !== undefined) {
      tokens.push({ text: match[4], kind: 'number' })
    } else if (match[5] !== undefined) {
      tokens.push({ text: match[5], kind: 'punct' })
    }

    lastIndex = idx + match[0].length
  }

  if (lastIndex < source.length) {
    tokens.push({ text: source.slice(lastIndex), kind: 'plain' })
  }
  return tokens
}

const TS_TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|\b(import|from|export|const|let|async|await|return|if|else|type|true|false|null|undefined|new)\b|\b(Promise|WebRtcCustomMessageHandler|SyncHostAdapters|SyncNamespaceConfig|string|number|boolean)\b|(\b\d+(?:\.\d+)?\b)|([{}()[\].,:;=>/]+)/g

export function tokenizeTypeScript(source: string): CodeToken[] {
  const tokens: CodeToken[] = []
  let lastIndex = 0

  for (const match of source.matchAll(TS_TOKEN_RE)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      tokens.push({ text: source.slice(lastIndex, idx), kind: 'plain' })
    }

    if (match[1] !== undefined) {
      tokens.push({ text: match[1], kind: 'comment' })
    } else if (match[2] !== undefined) {
      tokens.push({ text: match[2], kind: 'string' })
    } else if (match[3] !== undefined) {
      tokens.push({ text: match[3], kind: 'keyword' })
    } else if (match[4] !== undefined) {
      tokens.push({ text: match[4], kind: 'type' })
    } else if (match[5] !== undefined) {
      tokens.push({ text: match[5], kind: 'number' })
    } else if (match[6] !== undefined) {
      tokens.push({ text: match[6], kind: 'punct' })
    }

    lastIndex = idx + match[0].length
  }

  if (lastIndex < source.length) {
    tokens.push({ text: source.slice(lastIndex), kind: 'plain' })
  }
  return tokens
}
