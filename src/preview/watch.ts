import { WatchPreview } from '@untitledcharts/sonolus-next-rush-preview'
import PreviewWorker from '@untitledcharts/sonolus-next-rush-preview/worker?worker'
import configuration from 'sonolus-next-rush-engine/EngineConfiguration?url'
import rom from 'sonolus-next-rush-engine/EngineRom?url'
import watch from 'sonolus-next-rush-engine/EngineWatchData?url'
import background from './bg.png'
import { loadAtlases } from './skin'

// These buffers stay on the page. The worker only takes ownership of LevelData.
const binary = async (url: string) => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Next Rush resource failed (HTTP ${response.status})`)
    return response.arrayBuffer()
}

const loadResources = () =>
    Promise.all([loadAtlases(), binary(watch), binary(configuration), binary(rom)])

let resources: ReturnType<typeof loadResources> | undefined

export const createPreview = async (
    canvas: HTMLCanvasElement,
    level: Blob,
    speed: number,
    effects: boolean,
    antialias: boolean,
    canvas2d: boolean,
) => {
    const [{ skin, particle }, watchData, configData, engineRom] = await (resources ??=
        loadResources().catch((error: unknown) => {
            resources = undefined
            throw error
        }))
    return WatchPreview.create(
        canvas,
        {
            watch: watchData,
            configuration: configData,
            rom: engineRom,
            level,
            skin,
            background,
            particle: effects ? particle : undefined,
            runtime: {
                options: {
                    '#NOTE_SPEED': speed,
                    '#HAPTIC': 0,
                    '#NOTE_EFFECT': +effects,
                    '#LANE_EFFECT': +effects,
                    '#SLOT_EFFECT': +effects,
                },
            },
        },
        {
            worker: canvas2d ? false : new PreviewWorker(),
            relayout: true,
            // Keep rendering on the page when worker graphics are unavailable.
            offscreen: !canvas2d,
            renderer: canvas2d ? 'canvas2d' : 'auto',
            antialias,
            maxPixelRatio: 2,
        },
    )
}
