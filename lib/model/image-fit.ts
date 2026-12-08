import sharp from "sharp"
import { logger } from "../core/logger"

/** 送给模型的单张图片字节上限。正常压缩结果远小于此值。 */
export const MODEL_IMAGE_MAX_BYTES = 5 * 1024 * 1024
/** 再大就不下载。介于两个上限之间的原图先收下，再压缩。 */
export const IMAGE_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024
/**
 * 长边上限。视觉 token 随像素涨，不随 JPEG 质量涨。
 * 768 是还能看清界面文字的较小一边；再小，截图里的字容易读不出。
 */
export const MODEL_IMAGE_MAX_EDGE = 768
/** 在长边已经卡住之后，用较低质量把 base64 体积再压小。 */
export const MODEL_IMAGE_JPEG_QUALITY = 50

const FALLBACKS: Array<[edge: number, quality: number]> = [
  [MODEL_IMAGE_MAX_EDGE, MODEL_IMAGE_JPEG_QUALITY],
  [640, 40],
  [512, 35],
  [384, 30],
]

export interface FittedImage {
  data: Buffer
  mediaType: "image/jpeg"
  width?: number
  height?: number
}

export type FitImageFn = (
  input: Buffer,
  maxBytes: number
) => Promise<FittedImage | null>

const SHARP_INPUT = {
  failOn: "none" as const,
  animated: false,
  pages: 1,
  // 挡住解压炸弹。约 1.2 亿像素，够放下常见手机原图。
  limitInputPixels: 120_000_000,
}

/**
 * 把原图压成小 JPEG：长边不超过 768，质量 50。
 * 仍超过 maxBytes 时再缩小。解不开或压不到上限时返回 null。
 * 只取第一帧，动图不会整段进模型。不放大小图。
 */
export async function fitImageWithin(
  input: Buffer,
  maxBytes: number
): Promise<FittedImage | null> {
  try {
    for (const [edge, quality] of FALLBACKS) {
      const { data, info } = await sharp(input, SHARP_INPUT)
        .rotate()
        .resize({
          width: edge,
          height: edge,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer({ resolveWithObject: true })
      if (data.byteLength <= maxBytes) {
        return {
          data,
          mediaType: "image/jpeg",
          width: info.width,
          height: info.height,
        }
      }
    }
  } catch {
    return null
  }
  return null
}

/**
 * 能解码的图一律压成小 JPEG 再送模型。
 * 解不开且原图未超限时保留原字节；超限又压不动则返回 null。
 */
export async function encodeImageForModel(
  buf: Buffer,
  mediaType: string,
  opts: { maxBytes?: number; fit?: FitImageFn } = {}
): Promise<{ data: string; mediaType: string } | null> {
  const maxBytes = opts.maxBytes ?? MODEL_IMAGE_MAX_BYTES
  const fitted = await (opts.fit ?? fitImageWithin)(buf, maxBytes).catch(
    () => null
  )
  if (fitted && fitted.data.byteLength <= maxBytes) {
    const edge =
      fitted.width && fitted.height
        ? Math.max(fitted.width, fitted.height)
        : MODEL_IMAGE_MAX_EDGE
    logger.info(
      `[image] 压缩后送模型: ${buf.byteLength} → ${fitted.data.byteLength} 字节, 长边 ${edge}`,
      { scope: "image" }
    )
    return {
      data: fitted.data.toString("base64"),
      mediaType: fitted.mediaType,
    }
  }
  if (buf.byteLength <= maxBytes) {
    return { data: buf.toString("base64"), mediaType }
  }
  return null
}
