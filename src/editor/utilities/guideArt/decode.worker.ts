/// <reference lib="webworker" />

import { BlobSource, Input, MATROSKA, MP4, QTFF, VideoSampleSink, WEBM } from 'mediabunny'
import { createCellPacker, type CellFrame, type PackedGuideArt } from './pack'
import { readCells } from './palette'

export type DecodeRequest = {
    file: File
    columns: number
    rows: number
    start: number
    frameDuration: number
    frameCount: number
}
export type DecodeResponse =
    | { type: 'batch'; current: number; frames: PackedGuideArt['frames'] }
    | { type: 'complete'; frameEnds: number[] }
    | { type: 'error'; message: string }

const send = (message: DecodeResponse) => {
    self.postMessage(message)
}

const decode = async ({ file, columns, rows, start, frameDuration, frameCount }: DecodeRequest) => {
    const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] })
    try {
        const track = await input.getPrimaryVideoTrack()
        if (!track || !(await track.canDecode())) throw new Error('Unsupported video track')
        const context = new OffscreenCanvas(columns, rows).getContext('2d', {
            willReadFrequently: true,
        })
        if (!context) throw new Error('Offscreen canvas unavailable')
        context.imageSmoothingQuality = 'high'
        const first = await track.getFirstTimestamp()
        function* timestamps() {
            for (let i = 0; i < frameCount; i++)
                yield Math.max(first, start + (i + 0.5) * frameDuration)
        }

        const sink = new VideoSampleSink(track)
        const { append, frameEnds } = createCellPacker(columns, rows)
        let frames: PackedGuideArt['frames'] = []
        let previous: CellFrame | undefined
        let timestamp: number | undefined
        let current = 0
        let rects = 0
        let lastUpdate = performance.now()
        for await (const sample of sink.samplesAtTimestamps(timestamps())) {
            if (!sample) throw new Error('Missing video frame')
            try {
                if (!previous || timestamp !== sample.timestamp) {
                    context.clearRect(0, 0, columns, rows)
                    sample.draw(context, 0, 0, columns, rows)
                    previous = readCells(context.getImageData(0, 0, columns, rows).data)
                    timestamp = sample.timestamp
                }
            } finally {
                sample.close()
            }
            const frame = append(previous)
            if (frame) {
                frames.push(frame)
                rects += frame.rects.length
            }
            current++
            // Bound structured clone time and memory on phones, including dense grids.
            if (
                rects >= 2048 ||
                frames.length >= 64 ||
                performance.now() - lastUpdate > 80 ||
                current === frameCount
            ) {
                send({ type: 'batch', current, frames })
                frames = []
                rects = 0
                lastUpdate = performance.now()
            }
        }
        if (current !== frameCount) throw new Error('Incomplete video')
        send({ type: 'complete', frameEnds })
    } finally {
        input.dispose()
    }
}

self.onmessage = ({ data }: MessageEvent<DecodeRequest>) => {
    void decode(data).catch((error: unknown) => {
        send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    })
}
