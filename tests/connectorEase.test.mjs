import assert from 'node:assert/strict'
import test from 'node:test'
import { runnerImport } from 'vite'

const load = async (name) =>
    (await runnerImport('./src/' + name + '.ts', { configFile: false })).module
const { ease } = await load('ease')
const { createState } = await load('state/index')
const { serializeToLevelData, serializeToLevelDataIterable } = await load('levelData/serialize')

const close = (actual, expected) => {
    assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} differs from ${expected}`)
}

const curves = [
    ['inSine', 6, 1 - Math.cos(Math.PI / 8)],
    ['outSine', 7, Math.sin(Math.PI / 8)],
    ['inOutSine', 8, (1 - Math.SQRT1_2) / 2],
    ['outInSine', 9, Math.SQRT1_2 / 2],
]

test('Sine connectors reach both ends and use the correct quarter positions', () => {
    for (const [name, , quarter] of curves) {
        close(ease(name, 0), 0)
        close(ease(name, 0.25), quarter)
        close(ease(name, 1), 1)
        for (let i = 1; i <= 64; i++) assert.ok(ease(name, i / 64) >= ease(name, (i - 1) / 64))
    }
})

const makeSlide = (connectorEase) => {
    const note = {
        groupId: 1,
        stageId: 1,
        beat: 0,
        left: -4,
        size: 2,
        noteType: 'default',
        isAttached: false,
        isCritical: false,
        isFake: false,
        isConnectorSeparator: false,
        flickDirection: 'none',
        noteColor: 'default',
        sfx: 'default',
        connectorType: 'active',
        connectorEase,
        connectorColor: 'default',
        connectorIsFake: false,
        connectorActiveIsCritical: false,
        connectorGuideAlpha: 1,
        connectorLayer: 'top',
        connectorIsPassThrough: false,
        connectorPresentation: 'default',
    }
    return [note, { ...note, beat: 1, isAttached: true }, { ...note, beat: 4, left: 2, size: 4 }]
}

test('Attached ticks and both save paths follow the same v4 curve', () => {
    for (const [name, code, quarter] of curves) {
        const { store, groups, stages } = createState(
            {
                initialLife: 1000,
                isDynamicStages: false,
                bpms: [{ beat: 0, bpm: 120, meter: 3 }],
                groups: new Map([[1, { name: 'Default' }]]),
                stages: new Map([[1, { name: 'Stage', generateSimLines: 'global' }]]),
                cameraEvents: [],
                stageMaskEvents: [],
                stagePivotEvents: [],
                stageStyleEvents: [],
                stageTransformEvents: [],
                timeScales: [],
                slides: [makeSlide(name)],
            },
            0,
        )
        const middle = [...store.slides.note.values()][0][1]
        close(middle.left, -4 + 6 * quarter)
        close(middle.size, 2 + 2 * quarter)

        const args = [1000, false, 0, store, groups, stages]
        const { entities } = serializeToLevelData(...args)
        assert.deepEqual([...serializeToLevelDataIterable(...args).entities], entities)
        const field = (type, key) =>
            entities.find((e) => e.archetype === type).data.find((d) => d.name === key).value
        assert.equal(field('NormalHeadTapNote', 'connectorEase'), code)
        assert.equal(field('#BPM_CHANGE', 'meter'), 3)
        assert.equal(field('Initialization', 'revision'), 2)
    }
})
