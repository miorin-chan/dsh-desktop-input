type Request = { id: number; method: string; params: object }
type Reply = (id: number, value: unknown, error?: string | null) => void
type Message = { event: string; value: unknown } | { id: number; value?: unknown; error?: string }
interface WebView2 {
  postMessage(value: Request): void
  addEventListener(type: 'message', listener: (event: MessageEvent<Message>) => void): void
}

declare global {
  interface Window {
    webkit: { messageHandlers: { input: { postMessage(value: unknown): Promise<unknown> } } }
    chrome?: { webview?: WebView2 }
    inputBackend?: 'webkitgtk'
    desktopInput: { signal(type: string, value: unknown): void; reply: Reply }
  }
}

/** WKWebView returns a promise. WebView2 and WebKitGTK deliver replies separately. */
export function connectPanel(view: Window) {
  const webview = view.chrome?.webview
  const mac = !webview && view.inputBackend !== 'webkitgtk'
  const pending = new Map<number, { resolve(value: unknown): void; reject(reason: Error): void }>()
  const reply: Reply = (id, value, error) => {
    const request = pending.get(id)
    if (!request) return
    pending.delete(id)
    if (error) request.reject(new Error(error))
    else request.resolve(value)
  }
  webview?.addEventListener('message', ({ data }) => {
    if ('event' in data) view.desktopInput.signal(data.event, data.value)
    else reply(data.id, data.value, data.error)
  })
  function post(request: Request) {
    if (webview) webview.postMessage(request)
    else void view.webkit.messageHandlers.input.postMessage(JSON.stringify(request))
  }
  let serial = 0
  function native<T = void>(method: string, params: object = {}, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    const id = ++serial
    const cancel = () => {
      const message = { id, method: 'cancel', params: {} }
      if (mac) void view.webkit.messageHandlers.input.postMessage(message).catch(() => {})
      else {
        // A cancel shares the original request ID. A late success must no longer resolve it.
        reply(id, null, 'cancelled')
        post(message)
      }
    }
    const request = { id, method, params }
    const result = mac ? view.webkit.messageHandlers.input.postMessage(request) : new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      try { post(request) } catch (error) { pending.delete(id); reject(error) }
    })
    signal?.addEventListener('abort', cancel, { once: true })
    return result.finally(() => signal?.removeEventListener('abort', cancel)) as Promise<T>
  }
  return { mac, native, reply }
}
