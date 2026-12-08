import {
  encodeImageForModel,
  IMAGE_DOWNLOAD_MAX_BYTES,
  MODEL_IMAGE_MAX_BYTES,
  type FitImageFn,
} from "../../model/image-fit"

interface Segment {
  type: string
  data: Record<string, string>
}

// 从任意段数组抽文本与图片 url(get_msg / get_forward_msg 节点复用)。
// 不递归 reply/forward,防死循环与 token 爆炸。
export function extractSegments(segs: unknown): {
  text: string
  imageUrls: string[]
} {
  const imageUrls: string[] = []
  let text = ""
  if (Array.isArray(segs)) {
    for (const seg of segs as Segment[]) {
      if (seg?.type === "text") text += seg.data?.text ?? ""
      else if (seg?.type === "image") {
        const u = seg.data?.url ?? seg.data?.file
        if (u) imageUrls.push(u)
      }
    }
  } else if (typeof segs === "string") {
    const cq = /\[CQ:image,([^\]]*)\]/g
    let m: RegExpExecArray | null
    while ((m = cq.exec(segs)) !== null) {
      const args = Object.fromEntries(
        m[1]
          .split(",")
          .filter(Boolean)
          .map((kv) => {
            const i = kv.indexOf("=")
            return [kv.slice(0, i), kv.slice(i + 1)]
          })
      )
      const u = args.url ?? args.file
      if (u) imageUrls.push(u)
    }
    text = segs.replace(/\[CQ:[^\]]*\]/g, "")
  }
  return { text: text.trim(), imageUrls }
}

export interface ImageData {
  data: string // base64
  mediaType: string
}

/** 下载硬超时:NapCat 返回的多媒体 URL 不可信,挂起会卡死入站富化 */
const DEFAULT_DL_TIMEOUT_MS = 15_000
/** 压完仍超过这个才放弃。能解码的图都会先收到长边 768。 */
const DEFAULT_DL_MAX_BYTES = MODEL_IMAGE_MAX_BYTES
const DEFAULT_DL_FETCH_MAX_BYTES = IMAGE_DOWNLOAD_MAX_BYTES

export interface FetchImageBase64Opts {
  fetchFn?: typeof fetch
  timeoutMs?: number
  maxBytes?: number
  /** 超过这个才拒绝下载。默认 20MB。 */
  downloadMaxBytes?: number
  fit?: FitImageFn
}

// 下载图片 url → base64 + media_type。失败抛错,由调用方(enrich)兜底跳过。
// 能解码的图一律压成长边 768 的 JPEG 再送模型,用来减少视觉 token。
// 只有超过可下载上限,或压完仍超限,才抛错。
// AbortController 硬超时覆盖到 body 读取完毕(headers 先回、body 挂起同样要掐断)。
export async function fetchImageBase64(
  url: string,
  opts: FetchImageBase64Opts = {}
): Promise<ImageData> {
  const fetchFn = opts.fetchFn ?? fetch
  const timeoutMs = opts.timeoutMs ?? DEFAULT_DL_TIMEOUT_MS
  const maxBytes = opts.maxBytes ?? DEFAULT_DL_MAX_BYTES
  const downloadMaxBytes = opts.downloadMaxBytes ?? DEFAULT_DL_FETCH_MAX_BYTES
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  let res: Response
  let buf: Buffer
  try {
    res = await fetchFn(url, { signal: ac.signal })
    if (!res.ok) throw new Error(`图片下载失败 HTTP ${res.status}`)
    // Content-Length 只挡住明显过大的下载;模型上限之内的原图稍后压缩
    const cl = res.headers.get("content-length")
    if (cl != null && Number(cl) > downloadMaxBytes) {
      throw new Error(`图片超过可下载上限 ${downloadMaxBytes} 字节`)
    }
    // body 读取也在超时保护内:服务器回完 headers 再挂起是真实场景
    buf = Buffer.from(await res.arrayBuffer())
    if (buf.byteLength > downloadMaxBytes) {
      throw new Error(`图片超过可下载上限 ${downloadMaxBytes} 字节`)
    }
  } finally {
    clearTimeout(timer)
  }
  const ct = res.headers.get("content-type")?.split(";")[0]?.trim()
  const mediaType = ct && ct.startsWith("image/") ? ct : "image/jpeg"
  const encoded = await encodeImageForModel(buf, mediaType, {
    maxBytes,
    fit: opts.fit,
  })
  if (!encoded) {
    throw new Error(`图片压缩后仍超过大小上限 ${maxBytes} 字节`)
  }
  return encoded
}
