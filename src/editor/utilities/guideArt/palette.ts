import type { StoredGuideArtRect } from '../../../state/store/guideArt'
import { guideColors } from '../../../utils/colors'
import { clamp } from '../../../utils/math'
import type { CellFrame } from './pack'

const GUIDE_ALPHA = 0.6

const ALPHA_QUANT_STEPS = 20
const ALPHA_FINE_SCALE = 4

// Color matching is the hottest per-pixel operation during video conversion.
// Six bits per channel keeps the maximum input error to two 8-bit levels while
// replacing HSV conversion and a full palette scan with one typed-array lookup.
const PALETTE_LOOKUP_BITS = 6
const PALETTE_LOOKUP_SHIFT = 8 - PALETTE_LOOKUP_BITS

const palette = (Object.entries(guideColors) as [StoredGuideArtRect['color'], string][]).map(
    ([color, hex]) => {
        const rgb = hexToRgb(hex)
        return {
            color,
            rgb,
            hsv: rgbToHsv(rgb.r, rgb.g, rgb.b),
        }
    },
)

// Zero means uncached. Most guides use only a fraction of the 262144 possible bins.
const paletteLookup = new Uint8Array(1 << (3 * PALETTE_LOOKUP_BITS))

export const readCells = (data: Uint8ClampedArray): CellFrame => {
    const colors = new Uint8Array(data.length / 4)
    const alphas = new Uint8Array(data.length / 4)

    for (let i = 0; i < colors.length; i++) {
        const offset = i * 4
        const sourceAlpha = (data[offset + 3] ?? 0) / 255
        if (sourceAlpha < 0.04) continue

        const r = data[offset] ?? 0
        const g = data[offset + 1] ?? 0
        const b = data[offset + 2] ?? 0

        const colorIndex = getPaletteColorIndex(r, g, b)
        const entry = palette[colorIndex]
        if (!entry) throw new Error('Unexpected missing Guide palette')

        const opacity =
            colorIndex === blackPaletteIndex
                ? sourceAlpha
                : sourceAlpha * getPaletteOpacity(r, g, b, entry.rgb)

        colors[i] = colorIndex + 1
        alphas[i] = Math.round(
            clamp(opacity / GUIDE_ALPHA, 0, 2) * ALPHA_QUANT_STEPS * ALPHA_FINE_SCALE,
        )
    }

    return { colors, alphas }
}

const blackPaletteIndex = palette.findIndex(({ color }) => color === 'black')
const neutralPaletteIndex = palette.findIndex(({ color }) => color === 'neutral')
const purplePaletteIndex = palette.findIndex(({ color }) => color === 'purple')

const getPaletteColorIndex = (r: number, g: number, b: number) => {
    const index =
        ((r >> PALETTE_LOOKUP_SHIFT) << (PALETTE_LOOKUP_BITS * 2)) |
        ((g >> PALETTE_LOOKUP_SHIFT) << PALETTE_LOOKUP_BITS) |
        (b >> PALETTE_LOOKUP_SHIFT)
    const cached = paletteLookup[index]
    if (cached) return cached - 1
    const color = getClosestPaletteColorIndex(rgbToHsv(binCenter(r), binCenter(g), binCenter(b)))
    paletteLookup[index] = color + 1
    return color
}

const binCenter = (channel: number) =>
    ((channel >> PALETTE_LOOKUP_SHIFT) << PALETTE_LOOKUP_SHIFT) + (1 << (PALETTE_LOOKUP_SHIFT - 1))

const getClosestPaletteColorIndex = (source: { h: number; s: number; v: number }) => {
    if (source.v < 0.22) return blackPaletteIndex
    if (source.s < 0.08) return neutralPaletteIndex

    if (source.v < 0.65 && source.s < 0.4 && source.h >= 260) {
        return purplePaletteIndex
    }

    let closest = -1
    let closestDistance = Number.POSITIVE_INFINITY

    for (const [index, entry] of palette.entries()) {
        if (index === blackPaletteIndex || index === neutralPaletteIndex) continue

        const distance = Math.min(
            Math.abs(source.h - entry.hsv.h),
            360 - Math.abs(source.h - entry.hsv.h),
        )
        if (distance >= closestDistance) continue

        closest = index
        closestDistance = distance
    }

    return closest
}

const getPaletteOpacity = (
    r: number,
    g: number,
    b: number,
    target: { r: number; g: number; b: number },
) =>
    clamp(
        (r * target.r + g * target.g + b * target.b) /
            (target.r * target.r + target.g * target.g + target.b * target.b),
        0,
        1,
    )

function hexToRgb(hex: string) {
    const value = Number.parseInt(hex.slice(1), 16)
    return {
        r: (value >> 16) & 0xff,
        g: (value >> 8) & 0xff,
        b: value & 0xff,
    }
}

function rgbToHsv(r: number, g: number, b: number) {
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const delta = max - min
    let h = 0

    if (delta && max === r) h = 60 * (((g - b) / delta) % 6)
    else if (delta && max === g) h = 60 * ((b - r) / delta + 2)
    else if (delta) h = 60 * ((r - g) / delta + 4)

    return {
        h: h < 0 ? h + 360 : h,
        s: max ? delta / max : 0,
        v: max / 255,
    }
}
