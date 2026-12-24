import assert from 'node:assert/strict'
import test from 'node:test'
import { runnerImport } from 'vite'

const guide = './src/editor/utilities/guideArt'
const { module: pack } = await runnerImport(`${guide}/pack.ts`, { configFile: false })
const { module: palette } = await runnerImport(`${guide}/palette.ts`, { configFile: false })

const cell = (alpha) => ({ colors: Uint8Array.of(1), alphas: Uint8Array.of(alpha) })

test('Repeated source frames and slight alpha noise extend the same span', () => {
    const { append, frameEnds } = pack.createCellPacker(1, 1)
    const first = cell(40)
    assert.equal(append(first).rects[0].headAlpha, 0.5)
    for (let i = 1; i < 100; i++) assert.equal(append(first), undefined)
    assert.equal(append(cell(43)), undefined)
    assert.equal(append(cell(44)).rects[0].headAlpha, 0.55)
    assert.deepEqual(frameEnds, [101, 102])
})

test('Static sections, transparency and color changes preserve all samples', () => {
    const red = [255, 0, 0, 255]
    const clear = [255, 0, 0, 0]
    const blue = [0, 0, 255, 255]
    const samples = [red, red, clear, clear, blue, red].map((pixel) =>
        palette.readCells(new Uint8ClampedArray(pixel)),
    )
    const { frames, frameEnds } = pack.packCellFrames(samples, 1, 1)
    assert.deepEqual(frameEnds, [2, 4, 5, 6])
    assert.deepEqual(
        frames.map((frame) => frame.rects.map((rect) => rect.color)),
        [['red'], [], ['blue'], ['red']],
    )
})
