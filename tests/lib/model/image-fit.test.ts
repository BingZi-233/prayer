import sharp from "sharp"
import { describe, expect, it } from "vitest"
import {
  encodeImageForModel,
  fitImageWithin,
  MODEL_IMAGE_MAX_BYTES,
  MODEL_IMAGE_MAX_EDGE,
} from "@/lib/model/image-fit"

async function gradientPng(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      raw[i] = Math.floor((x / width) * 255)
      raw[i + 1] = Math.floor((y / height) * 255)
      raw[i + 2] = 40
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer()
}

describe("fitImageWithin", () => {
  it("把图片压到长边 768 的小 JPEG", async () => {
    const png = await gradientPng(1800, 1200)
    expect(png.byteLength).toBeGreaterThan(50_000)
    const fitted = await fitImageWithin(png, MODEL_IMAGE_MAX_BYTES)
    expect(fitted).not.toBeNull()
    expect(fitted!.mediaType).toBe("image/jpeg")
    expect(fitted!.data.byteLength).toBeLessThan(png.byteLength)
    expect(
      Math.max(fitted!.width ?? 0, fitted!.height ?? 0)
    ).toBeLessThanOrEqual(MODEL_IMAGE_MAX_EDGE)
    expect(await sharp(fitted!.data).metadata()).toMatchObject({
      format: "jpeg",
    })
  })

  it("解不开的字节返回 null", async () => {
    expect(await fitImageWithin(Buffer.from("not an image"), 1000)).toBeNull()
  })
})

describe("encodeImageForModel", () => {
  it("未超限的可解码图片也压缩,不原样送模型", async () => {
    const png = await gradientPng(1200, 800)
    expect(png.byteLength).toBeLessThan(MODEL_IMAGE_MAX_BYTES)
    const encoded = await encodeImageForModel(png, "image/png")
    expect(encoded?.mediaType).toBe("image/jpeg")
    const out = Buffer.from(encoded!.data, "base64")
    expect(out.byteLength).toBeLessThan(png.byteLength)
    const meta = await sharp(out).metadata()
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(
      MODEL_IMAGE_MAX_EDGE
    )
  })

  it("解不开且未超限时保留原字节和类型", async () => {
    const buf = Buffer.from([1, 2, 3])
    await expect(
      encodeImageForModel(buf, "image/png", { maxBytes: 10 })
    ).resolves.toEqual({
      data: buf.toString("base64"),
      mediaType: "image/png",
    })
  })

  it("默认模型上限是 5MB,长边 768", () => {
    expect(MODEL_IMAGE_MAX_BYTES).toBe(5 * 1024 * 1024)
    expect(MODEL_IMAGE_MAX_EDGE).toBe(768)
  })
})
