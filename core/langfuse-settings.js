// Accept values pasted either alone or as one line of Langfuse's .env snippet.
export function langfuseSettings(env) {
  function read(key) {
    const raw = (env[key] || '').trim()
    const value = raw.replace(new RegExp('^' + key + '\\s*=\\s*'), '').trim()
    return value.replace(/^(["'])(.*)\1$/, '$2').trim()
  }
  return {
    publicKey: read('LANGFUSE_PUBLIC_KEY'),
    secretKey: read('LANGFUSE_SECRET_KEY'),
    baseUrl: read('LANGFUSE_BASE_URL').replace(/\/+$/, ''),
  }
}

export function configurationError({ publicKey, secretKey, baseUrl }) {
  if (!baseUrl || !publicKey || !secretKey) return 'missing'
  if (!/^pk-lf-[\w-]+$/.test(publicKey) || !/^sk-lf-[\w-]+$/.test(secretKey)) return 'invalid_keys'
  if (!URL.canParse(baseUrl)) return 'invalid_url'
  const url = new URL(baseUrl)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return 'invalid_url'
  return null
}
