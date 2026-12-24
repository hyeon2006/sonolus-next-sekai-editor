import type { ConnectorLayer } from '../../../chart/note'
import type { StoredGuideArtFrame, StoredGuideArtRect } from '../../../state/store/guideArt'
import { clamp } from '../../../utils/math'
import type { DecodeRequest, DecodeResponse } from './decode.worker'
import DecodeWorker from './decode.worker?worker'
import { packCellFrames, type CellFrame, type PackedGuideArt } from './pack'
import PackWorker from './pack.worker?worker'
import { readCells } from './palette'

export type GuideArtRect = StoredGuideArtRect
export type GuideArtFrame = StoredGuideArtFrame

export type GuideMediaSource =
    | {
          kind: 'image'
          name: string
          width: number
          height: number
          url: string
          bitmap: ImageBitmap
      }
    | {
          kind: 'video'
          name: string
          width: number
          height: number
          duration: number
          url: string
          file: File
          video: HTMLVideoElement
      }

export type PreparedGuideArt = {
    kind: 'image' | 'video'
    name: string
    aspectRatio: number
    widthLanes: number
    columns: number
    rows: number
    frames: GuideArtFrame[]
    layer: ConnectorLayer
    frameEnds?: number[]
    frameDuration?: number
    compatibility?: boolean
    compatibilityNoteSpeed?: number
    entranceDuration?: number
    holdDuration?: number
    exitDuration?: number
}

export type PrepareGuideArtOptions = {
    widthLanes: number
    columns: number
    layer: ConnectorLayer
    fps: number
    start: number
    end: number
    compatibility: boolean
    compatibilityNoteSpeed: number
    entranceDuration: number
    holdDuration: number
    exitDuration: number
    onProgress?: (current: number, total: number) => void
}

export class GuideArtConversionError extends Error {
    constructor(
        public readonly code: 'unsupported' | 'invalidRange' | 'invalidTiming' | 'tooManySegments',
    ) {
        super(code)
    }
}

const MAX_IMAGE_SEGMENTS = 4000
const MAX_VIDEO_DECODE_WORKERS = 12
const MAX_CONCURRENT_VIDEO_PIXELS = 1920 * 1080 * MAX_VIDEO_DECODE_WORKERS
const MAX_VIDEO_DECODE_PLAYBACK_RATE = 8
const VIDEO_DECODE_TARGET_CALLBACK_RATE = 30
// Seeks can cost hundreds of milliseconds each on keyframe sparse videos, so only
// trivially small conversions decode purely by seeking.
const VIDEO_SEEK_DECODE_MAX_FRAMES = 24
const REPAIR_SOURCE_GAP_FACTOR = 1.25
const STATIC_REPAIR_FILL_MAX_FRAMES = 32

export const loadGuideMedia = async (file: File): Promise<GuideMediaSource> => {
    const kind = getMediaKind(file)
    if (!kind) throw new GuideArtConversionError('unsupported')

    const url = URL.createObjectURL(file)

    try {
        if (kind === 'image') {
            const bitmap = await createImageBitmap(file)
            return {
                kind,
                name: file.name,
                width: bitmap.width,
                height: bitmap.height,
                url,
                bitmap,
            }
        }

        const video = document.createElement('video')
        video.preload = 'metadata'
        video.muted = true
        video.playsInline = true
        video.src = url

        await waitForVideoMetadata(video)

        return {
            kind,
            name: file.name,
            width: video.videoWidth,
            height: video.videoHeight,
            duration: video.duration,
            file,
            url,
            video,
        }
    } catch (error) {
        URL.revokeObjectURL(url)
        if (error instanceof GuideArtConversionError) throw error
        throw new GuideArtConversionError('unsupported')
    }
}

export const disposeGuideMedia = (source: GuideMediaSource | undefined) => {
    if (!source) return

    if (source.kind === 'image') {
        source.bitmap.close()
    } else {
        source.video.pause()
        source.video.removeAttribute('src')
        source.video.load()
    }

    URL.revokeObjectURL(source.url)
}

export const prepareGuideArt = async (
    source: GuideMediaSource,
    options: PrepareGuideArtOptions,
): Promise<PreparedGuideArt> => {
    const columns = Math.round(options.columns)
    const rows = Math.max(1, Math.round((columns * source.height) / source.width))

    if (source.kind === 'image') {
        if (
            !isValidDuration(options.entranceDuration) ||
            !isValidDuration(options.holdDuration) ||
            !isValidDuration(options.exitDuration)
        ) {
            throw new GuideArtConversionError('invalidTiming')
        }

        options.onProgress?.(0, 1)
        const cells = createFrameCapturer(columns, rows)(source.bitmap)
        const frame = packCellFrames([cells], columns, rows).frames[0]
        if (!frame) throw new GuideArtConversionError('unsupported')
        if (frame.rects.length > MAX_IMAGE_SEGMENTS)
            throw new GuideArtConversionError('tooManySegments')

        options.onProgress?.(1, 1)

        return {
            kind: source.kind,
            name: source.name,
            aspectRatio: source.height / source.width,
            widthLanes: options.widthLanes,
            columns,
            rows,
            frames: [frame],
            layer: options.layer,
            entranceDuration: options.entranceDuration,
            holdDuration: options.holdDuration,
            exitDuration: options.exitDuration,
        }
    }

    const start = clamp(options.start, 0, source.duration)
    const end = clamp(options.end, 0, source.duration)
    if (!(end > start) || !(options.fps > 0)) throw new GuideArtConversionError('invalidRange')

    const frameCount = Math.ceil((end - start) * options.fps)
    const frameDuration = (end - start) / frameCount
    const progressTotal = frameCount * 2
    let reported = -1
    const report = (current: number) => {
        if (current <= reported) return
        reported = current
        options.onProgress?.(current, progressTotal)
    }
    report(0)
    let packed: PackedGuideArt | undefined
    if (
        typeof VideoDecoder !== 'undefined' &&
        typeof OffscreenCanvas !== 'undefined' &&
        typeof Worker !== 'undefined'
    ) {
        try {
            packed = await decodeInWorker(
                { file: source.file, columns, rows, start, frameDuration, frameCount },
                (current) => {
                    report(Math.min(progressTotal - 1, current * 2))
                },
            )
        } catch (error) {
            // Some devices advertise WebCodecs but cannot decode this codec/profile.
            console.warn('Using browser video playback for Guide art', error)
        }
    }
    if (!packed) {
        const cellFrames = await decodeVideoFramesWithPlayback(
            source,
            columns,
            rows,
            start,
            frameDuration,
            frameCount,
            report,
        )
        packed = await packCellFramesInWorker(cellFrames, columns, rows, (current) => {
            report(Math.min(progressTotal - 1, frameCount + current))
        })
    }
    report(progressTotal)
    const { frames, frameEnds } = packed

    return {
        kind: source.kind,
        name: source.name,
        aspectRatio: source.height / source.width,
        widthLanes: options.widthLanes,
        columns,
        rows,
        frames,
        layer: options.layer,
        frameEnds,
        frameDuration,
        compatibility: options.compatibility,
        compatibilityNoteSpeed: options.compatibilityNoteSpeed,
    }
}

const packCellFramesInWorker = (
    cellFrames: CellFrame[],
    columns: number,
    rows: number,
    onProgress: (current: number) => void,
) =>
    new Promise<PackedGuideArt>((resolve, reject) => {
        if (typeof Worker === 'undefined') {
            resolve(packCellFrames(cellFrames, columns, rows, onProgress))
            return
        }
        const worker = new PackWorker()
        const finish = () => {
            worker.terminate()
        }

        worker.onmessage = (
            event: MessageEvent<
                | { type: 'progress'; current: number }
                | { type: 'complete'; packed: PackedGuideArt }
                | { type: 'error'; message: string }
            >,
        ) => {
            if (event.data.type === 'progress') {
                onProgress(event.data.current)
                return
            }

            finish()
            if (event.data.type === 'complete') {
                resolve(event.data.packed)
            } else {
                reject(new Error(event.data.message))
            }
        }
        worker.onerror = () => {
            finish()
            reject(new GuideArtConversionError('unsupported'))
        }

        const buffers = new Set<ArrayBuffer>()
        for (const frame of cellFrames) {
            buffers.add(frame.colors.buffer as ArrayBuffer)
            buffers.add(frame.alphas.buffer as ArrayBuffer)
        }
        worker.postMessage({ cellFrames, columns, rows }, [...buffers])
    })

const getMediaKind = (file: File) => {
    if (file.type.startsWith('image/')) return 'image'
    if (file.type.startsWith('video/')) return 'video'

    const extension = file.name.split('.').at(-1)?.toLowerCase()
    if (extension && ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg'].includes(extension))
        return 'image'
    if (extension && ['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(extension)) return 'video'
}

const isValidDuration = (value: number) => Number.isFinite(value) && value >= 0

const waitForVideoMetadata = (video: HTMLVideoElement) =>
    new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
            onError()
        }, 15000)
        const cleanup = () => {
            clearTimeout(timeout)
            video.removeEventListener('loadedmetadata', onLoaded)
            video.removeEventListener('error', onError)
        }
        const onLoaded = () => {
            cleanup()
            if (!Number.isFinite(video.duration) || !video.videoWidth || !video.videoHeight) {
                reject(new GuideArtConversionError('unsupported'))
                return
            }
            resolve()
        }
        const onError = () => {
            cleanup()
            reject(new GuideArtConversionError('unsupported'))
        }

        video.addEventListener('loadedmetadata', onLoaded)
        video.addEventListener('error', onError)

        if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
            onLoaded()
        } else {
            video.load()
        }
    })

const decodeInWorker = async (request: DecodeRequest, onProgress: (current: number) => void) => {
    const worker = new DecodeWorker()
    let timeout: number | undefined
    try {
        return await new Promise<PackedGuideArt>((resolve, reject) => {
            const frames: GuideArtFrame[] = []
            const resetTimeout = () => {
                clearTimeout(timeout)
                timeout = window.setTimeout(() => {
                    reject(new Error('Video decoder stalled'))
                }, 15000)
            }
            worker.onerror = worker.onmessageerror = () => {
                reject(new Error('Video worker failed'))
            }
            worker.onmessage = ({ data }: MessageEvent<DecodeResponse>) => {
                if (data.type === 'error') {
                    reject(new Error(data.message))
                } else if (data.type === 'complete') {
                    resolve({ frames, frameEnds: data.frameEnds })
                } else {
                    resetTimeout()
                    frames.push(...data.frames)
                    onProgress(data.current)
                }
            }
            resetTimeout()
            worker.postMessage(request)
        })
    } finally {
        clearTimeout(timeout)
        worker.terminate()
    }
}

const decodeVideoFramesWithPlayback = async (
    source: Extract<GuideMediaSource, { kind: 'video' }>,
    columns: number,
    rows: number,
    start: number,
    frameDuration: number,
    frameCount: number,
    onProgress: PrepareGuideArtOptions['onProgress'],
) => {
    const workerCount = getVideoDecodeWorkerCount(source, frameCount)
    const videos = [source.video]

    for (let i = 1; i < workerCount; i++) {
        const video = document.createElement('video')
        video.preload = 'auto'
        video.muted = true
        video.playsInline = true
        video.src = source.url
        videos.push(video)
    }

    const frames: (CellFrame | undefined)[] = Array.from({ length: frameCount })
    const coverStarts = new Float64Array(frameCount).fill(Number.NEGATIVE_INFINITY)
    let minPresentedDelta = Number.POSITIVE_INFINITY
    let completed = 0

    const sampleTimeAt = (index: number) => start + (index + 0.5) * frameDuration
    // Low sample counts decode entirely by seeking, which is frame exact and cheap
    // there, while playback capture stays the fast path for long conversions.
    const preferSeek = frameCount <= VIDEO_SEEK_DECODE_MAX_FRAMES

    try {
        await Promise.all(videos.slice(1).map(waitForVideoMetadata))

        const results = await Promise.allSettled(
            videos.map(async (video, workerIndex) => {
                const captureFrame = createFrameCapturer(columns, rows)
                const from = Math.floor((frameCount * workerIndex) / workerCount)
                const to = Math.floor((frameCount * (workerIndex + 1)) / workerCount)

                const setFrame = (index: number, cells: CellFrame, coverStart: number) => {
                    if (!frames[index]) {
                        completed++
                        onProgress?.(completed, frameCount)
                    }
                    frames[index] = cells
                    coverStarts[index] = coverStart
                }

                if (!preferSeek && 'requestVideoFrameCallback' in video) {
                    await decodeVideoWorkerByPlayback(
                        video,
                        from,
                        to,
                        start,
                        frameDuration,
                        captureFrame,
                        setFrame,
                        (delta) => {
                            if (delta > 0.001 && delta < minPresentedDelta) {
                                minPresentedDelta = delta
                            }
                        },
                    )
                } else {
                    await decodeVideoWorkerBySeeking(
                        video,
                        from,
                        to,
                        start,
                        frameDuration,
                        captureFrame,
                        setFrame,
                    )
                }
            }),
        )

        const failure = results.find((result) => result.status === 'rejected')
        if (failure?.status === 'rejected') throw failure.reason

        // Playback assigns each sample the frame the video actually presented at that
        // time; a sample is only suspect when its covering frame is older than half an
        // output frame and older than one source frame, meaning a presentation was
        // missed. Static spans fill from one capture when both ends show identical
        // cells, so repairs stay cheap for still sections too.
        const sourceFrameGap = Number.isFinite(minPresentedDelta) ? minPresentedDelta : 0
        const staleTolerance = Math.max(
            frameDuration / 2,
            REPAIR_SOURCE_GAP_FACTOR * sourceFrameGap,
        )
        const staleRanges: [number, number][] = []
        for (let index = 0; index < frameCount; index++) {
            const coverStart = coverStarts[index] ?? Number.NEGATIVE_INFINITY
            if (frames[index] && Math.abs(sampleTimeAt(index) - coverStart) <= staleTolerance)
                continue

            const last = staleRanges.at(-1)
            if (last?.[1] === index - 1) {
                last[1] = index
            } else {
                staleRanges.push([index, index])
            }
        }

        if (staleRanges.length) {
            const repairWorkerCount = Math.min(videos.length, staleRanges.length)
            const repairResults = await Promise.allSettled(
                videos.slice(0, repairWorkerCount).map(async (video, workerIndex) => {
                    const captureFrame = createFrameCapturer(columns, rows)

                    for (let i = workerIndex; i < staleRanges.length; i += repairWorkerCount) {
                        const range = staleRanges[i]
                        if (!range) continue

                        await repairVideoRangeBySeeking(
                            video,
                            captureFrame,
                            range[0],
                            range[1],
                            sampleTimeAt,
                            (index, cells) => {
                                if (!frames[index]) {
                                    completed++
                                    onProgress?.(completed, frameCount)
                                }
                                frames[index] = cells
                            },
                        )
                    }
                }),
            )

            const repairFailure = repairResults.find((result) => result.status === 'rejected')
            if (repairFailure?.status === 'rejected') throw repairFailure.reason
        }
    } finally {
        for (const video of videos.slice(1)) {
            video.pause()
            video.removeAttribute('src')
            video.load()
        }
    }

    return frames.map((frame) => {
        if (!frame) throw new GuideArtConversionError('unsupported')
        return frame
    })
}

const getVideoDecodeWorkerCount = (
    source: Extract<GuideMediaSource, { kind: 'video' }>,
    frameCount: number,
) => {
    const hardwareWorkers = Math.max(1, (navigator.hardwareConcurrency || 2) - 2)
    const resolutionWorkers = Math.max(
        1,
        Math.floor(MAX_CONCURRENT_VIDEO_PIXELS / (source.width * source.height)),
    )
    const mobile = navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches
    // Avoid simultaneous hardware decoder exhaustion and repeated keyframe seeks.
    const limit = mobile
        ? source.width * source.height > 1920 * 1080
            ? 1
            : 2
        : MAX_VIDEO_DECODE_WORKERS
    return Math.min(Math.ceil(frameCount / 12), limit, hardwareWorkers, resolutionWorkers)
}

const decodeVideoWorkerByPlayback = async (
    video: HTMLVideoElement,
    from: number,
    to: number,
    start: number,
    frameDuration: number,
    captureFrame: (source: CanvasImageSource) => CellFrame,
    setFrame: (index: number, cells: CellFrame, coverStart: number) => void,
    onPresentedDelta: (delta: number) => void,
) => {
    await seekVideo(video, start + from * frameDuration)

    const playbackRate = clamp(
        VIDEO_DECODE_TARGET_CALLBACK_RATE * frameDuration,
        1,
        MAX_VIDEO_DECODE_PLAYBACK_RATE,
    )
    let index = from
    let previousPresentedTime = Number.NEGATIVE_INFINITY

    await new Promise<void>((resolve, reject) => {
        let callbackId = 0
        let stalled: number | undefined
        let settled = false

        const cleanup = () => {
            clearTimeout(stalled)
            if (callbackId) video.cancelVideoFrameCallback(callbackId)
            video.removeEventListener('ended', onEnded)
            video.removeEventListener('error', onError)
            video.pause()
            video.playbackRate = 1
        }
        const finish = () => {
            if (settled) return
            settled = true
            cleanup()
            resolve()
        }
        const fail = () => {
            if (settled) return
            settled = true
            cleanup()
            reject(new GuideArtConversionError('unsupported'))
        }
        // Background tabs and mobile power saving can suspend frame callbacks.
        // Seek the remaining samples if playback cannot make progress.
        const resumeBySeeking = () => {
            if (settled) return
            settled = true
            cleanup()
            void decodeVideoWorkerBySeeking(
                video,
                index,
                to,
                start,
                frameDuration,
                captureFrame,
                setFrame,
            ).then(resolve, reject)
        }
        const scheduleFrame = () => {
            clearTimeout(stalled)
            stalled = window.setTimeout(resumeBySeeking, 3000)
            callbackId = video.requestVideoFrameCallback(onVideoFrame)
        }
        const onEnded = () => {
            if (index < to) {
                const cells = captureFrame(video)
                while (index < to) {
                    setFrame(index, cells, video.currentTime)
                    index++
                }
            }
            finish()
        }
        const onError = () => {
            fail()
        }
        const onVideoFrame = (_now: number, metadata: { mediaTime: number }): void => {
            if (previousPresentedTime !== Number.NEGATIVE_INFINITY) {
                onPresentedDelta(metadata.mediaTime - previousPresentedTime)
            }
            previousPresentedTime = metadata.mediaTime

            // A callback is delivered for every decoded source frame, which can be
            // several times the requested output FPS. Only read the canvas when this
            // presentation reaches an output sample. This avoids most draw and
            // readback work for 30/60 FPS sources. The first presentation at or
            // after the sample stays within one source-frame interval; the repair
            // pass still handles larger presentation gaps.
            const firstSampleTime = start + (index + 0.5) * frameDuration
            if (index < to && firstSampleTime <= metadata.mediaTime) {
                const cells = captureFrame(video)
                do {
                    setFrame(index, cells, metadata.mediaTime)
                    index++
                } while (index < to && start + (index + 0.5) * frameDuration <= metadata.mediaTime)
            }

            if (index >= to) {
                finish()
                return
            }
            scheduleFrame()
        }

        video.addEventListener('ended', onEnded)
        video.addEventListener('error', onError)
        video.playbackRate = playbackRate
        scheduleFrame()
        void video.play().catch(resumeBySeeking)
    })
}

const decodeVideoWorkerBySeeking = async (
    video: HTMLVideoElement,
    from: number,
    to: number,
    start: number,
    frameDuration: number,
    captureFrame: (source: CanvasImageSource) => CellFrame,
    setFrame: (index: number, cells: CellFrame, coverStart: number) => void,
) => {
    for (let i = from; i < to; i++) {
        const sampleTime = start + (i + 0.5) * frameDuration
        await seekVideo(video, sampleTime)
        setFrame(i, captureFrame(video), sampleTime)
        if ((i - from) % 4 === 3) await yieldToMainThread()
    }
}

const repairVideoRangeBySeeking = async (
    video: HTMLVideoElement,
    captureFrame: (source: CanvasImageSource) => CellFrame,
    first: number,
    last: number,
    sampleTimeAt: (index: number) => number,
    setFrame: (index: number, cells: CellFrame) => void,
) => {
    const captured = new Map<number, CellFrame>()
    const captureAt = async (index: number) => {
        let cells = captured.get(index)
        if (!cells) {
            await seekVideo(video, sampleTimeAt(index))
            cells = captureFrame(video)
            captured.set(index, cells)
        }
        return cells
    }

    // Capture both ends of a span; identical cells mean a still section one capture
    // can fill, otherwise bisect until every differing frame is captured.
    const fill = async (lo: number, hi: number): Promise<void> => {
        const loCells = await captureAt(lo)
        const hiCells = await captureAt(hi)
        setFrame(lo, loCells)
        setFrame(hi, hiCells)

        if (hi - lo <= 1) return

        if (hi - lo <= STATIC_REPAIR_FILL_MAX_FRAMES && isSameCellFrame(loCells, hiCells)) {
            for (let index = lo + 1; index < hi; index++) setFrame(index, loCells)
            return
        }

        const mid = (lo + hi) >> 1
        await fill(lo, mid)
        await fill(mid, hi)
    }

    await fill(first, last)
}

const isSameCellFrame = (a: CellFrame, b: CellFrame) =>
    isSameBytes(a.colors, b.colors) && isSameBytes(a.alphas, b.alphas)

const seekVideo = (video: HTMLVideoElement, time: number) =>
    new Promise<void>((resolve, reject) => {
        if (
            video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
            Math.abs(video.currentTime - time) < 1e-4
        ) {
            resolve()
            return
        }

        const timeout = window.setTimeout(() => {
            onError()
        }, 15000)
        const cleanup = () => {
            clearTimeout(timeout)
            video.removeEventListener('seeked', onSeeked)
            video.removeEventListener('error', onError)
        }
        const onSeeked = () => {
            cleanup()
            resolve()
        }
        const onError = () => {
            cleanup()
            reject(new GuideArtConversionError('unsupported'))
        }

        video.addEventListener('seeked', onSeeked)
        video.addEventListener('error', onError)
        video.currentTime = time
    })

const createFrameCapturer = (columns: number, rows: number) => {
    const canvas = document.createElement('canvas')
    canvas.width = columns
    canvas.height = rows

    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new GuideArtConversionError('unsupported')

    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'

    return (source: CanvasImageSource): CellFrame => {
        context.clearRect(0, 0, columns, rows)
        context.drawImage(source, 0, 0, columns, rows)

        const data = context.getImageData(0, 0, columns, rows).data
        return readCells(data)
    }
}

const isSameBytes = (a: Uint8Array, b: Uint8Array) => {
    if (a.length !== b.length) return false

    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false
    }

    return true
}

// MessageChannel yields to input/rendering without waiting for the next animation
// frame. Besides avoiding a 60 Hz throughput cap, this also keeps conversions
// moving in throttled/background tabs where requestAnimationFrame may pause.
const yieldToMainThread = () =>
    new Promise<void>((resolve) => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
            channel.port1.close()
            channel.port2.close()
            resolve()
        }
        channel.port2.postMessage(undefined)
    })
