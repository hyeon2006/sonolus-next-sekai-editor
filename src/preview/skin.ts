import { readCollection, type PreviewSource } from '@untitledcharts/sonolus-next-rush-preview'
import { guideColors, noteAccentColors } from '../utils/colors'

const loadPackage = async (name: 'skin' | 'particle') => {
    try {
        const response = await fetch(`${import.meta.env.BASE_URL}resource/${name}.scp`)
        if (!response.ok || response.headers.get('content-type')?.includes('text/html')) return
        const collection = await readCollection(response)
        return name === 'skin'
            ? await collection.skin(collection.items.skins[0]?.name)
            : await collection.particle(collection.items.particles[0]?.name)
    } catch (error) {
        console.warn(`Could not load optional ${name} package`, error)
    }
}

// Use editor colors when the installation has no custom Sonolus collection.
const editorSkin = async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 512
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is unavailable')
    const sprites: { name: string; x: number; y: number; w: number; h: number }[] = []
    const add = (name: string, color: string, path = 'M0 0H64V64H0Z') => {
        const x = (sprites.length % 8) * 64
        const y = Math.floor(sprites.length / 8) * 64
        sprites.push({ name, x, y, w: 64, h: 64 })
        context.setTransform(1, 0, 0, 1, x, y)
        context.fillStyle = color
        context.fill(new Path2D(path))
    }
    add('#LANE', '#131828cc')
    add('#STAGE_LEFT_BORDER', '#afc6ff')
    add('#STAGE_RIGHT_BORDER', '#afc6ff')
    add('#JUDGMENT_LINE', '#ffffff', 'M0 27H64V37H0Z')
    add('#SIMULTANEOUS_CONNECTION_NEUTRAL', '#ffffff99')
    for (const key of Object.keys(guideColors) as (keyof typeof guideColors)[]) {
        const suffix = key.toUpperCase()
        const color = noteAccentColors[key]
        add('#NOTE_HEAD_' + suffix, color, 'M6 4H58L63 10V54L58 60H6L1 54V10Z')
        context.fillStyle = '#ffffffcc'
        context.fillRect(5, 12, 54, 11)
        add('#NOTE_TICK_' + suffix, color, 'M32 0L64 32L32 64L0 32Z')
        add('#DIRECTIONAL_MARKER_' + suffix, color, 'M0 32L32 0L64 32V60L32 28L0 60Z')
        add('#NOTE_CONNECTION_' + suffix + '_SEAMLESS', guideColors[key])
    }
    const data = new Blob([
        JSON.stringify({
            width: canvas.width,
            height: canvas.height,
            interpolation: true,
            sprites,
        }),
    ])
    const texture = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (blob) resolve(blob)
            else reject(new Error('Could not encode skin'))
        })
    })
    return { data, texture }
}

type Atlases = Pick<PreviewSource, 'skin' | 'particle'>

export const loadAtlases = async (): Promise<Atlases> => {
    const [skin, particle] = await Promise.all([loadPackage('skin'), loadPackage('particle')])
    return { skin: skin ?? (await editorSkin()), particle }
}
