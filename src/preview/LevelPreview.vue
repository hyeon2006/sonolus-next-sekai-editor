<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { view } from '../editor/view'
import { initialLife } from '../history/initialLife'
import { bgm } from '../history/bgm'
import { isDynamicStages } from '../history/dynamicStages'
import { groups } from '../history/groups'
import { stages } from '../history/stages'
import { store } from '../history/store'
import { isPlaying } from '../player'
import type { WatchPreview } from '@untitledcharts/sonolus-next-rush-preview'
import { serializeToLevelDataIterable } from '../levelData/serialize'
import { gzipLevelData } from '../levelData/gzip'

const TARGET_ASPECT_RATIO = 16 / 9

const container = useTemplateRef('container')
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')

const noteSpeed = ref(6)

const renderScale = ref(1)

const showControls = ref(false)
const showEffects = ref(true)

const antialias = ref(true)
const canvas2d = ref(false)
const lockAspectRatio = ref(true)

const status = ref<'loading' | 'error' | 'ready'>('loading')
const canvasKey = ref(0)
let player: WatchPreview | undefined
let timer: number | undefined
let revision = 0
let loading = false
let pending = false
let disposed = false

// Serialize loads so fast successive edits never start concurrent Watch engines.
const reload = () => {
    revision++
    // Disposing also releases an outstanding first seek on a failed worker.
    if (loading) {
        player?.dispose()
        player = undefined
    }
    pending = false
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
        pending = true
        void loadLatest()
    }, 150)
}

const handlePreviewError = (current: number, error: unknown) => {
    if (current !== revision) return
    player?.dispose()
    player = undefined
    if (!canvas2d.value) {
        canvas2d.value = true
        return
    }

    revision++
    console.error('Next Rush preview failed', error)
    status.value = 'error'
}

const loadLatest = async () => {
    if (loading || disposed || !pending) return
    pending = false
    loading = true
    const current = revision
    status.value = 'loading'
    player?.dispose()
    player = undefined
    // A canvas transferred to a worker cannot be reused.
    canvasKey.value++
    try {
        await nextTick()
        if (!canvas.value || current !== revision) return
        const data = serializeToLevelDataIterable(
            initialLife.value,
            isDynamicStages.value,
            bgm.value.offset,
            store.value,
            groups.value,
            stages.value,
        )
        const [{ createPreview }, chunks] = await Promise.all([
            import('./watch'),
            gzipLevelData(data),
        ])
        if (current !== revision) return
        const next = await createPreview(
            canvas.value,
            new Blob(chunks),
            noteSpeed.value,
            showEffects.value,
            antialias.value,
            canvas2d.value,
        )
        if (current !== revision) {
            next.dispose()
            return
        }
        player = next
        next.addEventListener('error', (event) => {
            handlePreviewError(current, event)
        })
        const initialTime = view.cursorTime
        await next.seek(initialTime)
        if (current !== revision) return
        status.value = 'ready'
        if (view.cursorTime !== initialTime) await next.seek(view.cursorTime)
    } catch (error) {
        handlePreviewError(current, error)
    } finally {
        loading = false
        void loadLatest()
    }
}

watch(
    [
        store,
        groups,
        stages,
        initialLife,
        isDynamicStages,
        () => bgm.value.offset,
        noteSpeed,
        showEffects,
        antialias,
    ],
    reload,
)
watch(canvas2d, reload, { flush: 'sync' })

// The editor owns audio and playback rate. Never start a second audio clock.
watch(
    () => view.cursorTime,
    (time) => {
        if (!player || status.value !== 'ready') return

        const current = revision
        void player.seek(time).catch((error: unknown) => {
            handlePreviewError(current, error)
        })
    },
)

const canvasWidth = ref(0)
const canvasHeight = ref(0)
const canvasLeft = ref(0)
const canvasTop = ref(0)

let containerWidth = 0
let containerHeight = 0

const canvasStyle = computed(() => ({
    left: `${canvasLeft.value}px`,
    top: `${canvasTop.value}px`,
    width: `${canvasWidth.value}px`,
    height: `${canvasHeight.value}px`,
}))

const MIN_ASPECT_RATIO = 4 / 3

const updateCanvasSize = () => {
    if (!containerWidth || !containerHeight) return

    const containerAspectRatio = containerWidth / containerHeight
    const aspectRatio = lockAspectRatio.value
        ? TARGET_ASPECT_RATIO
        : Math.max(MIN_ASPECT_RATIO, containerAspectRatio)

    const width = Math.min(containerWidth, containerHeight * aspectRatio)
    const height = width / aspectRatio
    const pixelRatio = devicePixelRatio || 1

    canvasWidth.value = Math.round(width * pixelRatio) / pixelRatio
    canvasHeight.value = Math.round(height * pixelRatio) / pixelRatio
    canvasLeft.value =
        Math.round(((containerWidth - canvasWidth.value) / 2) * pixelRatio) / pixelRatio
    canvasTop.value =
        Math.round(((containerHeight - canvasHeight.value) / 2) * pixelRatio) / pixelRatio
}

watch(lockAspectRatio, updateCanvasSize)

const resizeObserver = new ResizeObserver(([entry]) => {
    if (!entry) return

    containerWidth = entry.contentRect.width
    containerHeight = entry.contentRect.height
    updateCanvasSize()
})

const onSpeedChange = (event: Event) => {
    const input = event.target as HTMLInputElement

    const value = Number.parseFloat(input.value)
    if (Number.isFinite(value)) {
        noteSpeed.value = Math.min(12, Math.max(1, Math.round(value * 100) / 100))
    }

    input.value = noteSpeed.value.toString()
}

const onScaleChange = (event: Event) => {
    const input = event.target as HTMLInputElement

    const value = Number.parseFloat(input.value)
    if (Number.isFinite(value)) {
        renderScale.value = Math.min(2, Math.max(0.25, Math.round(value * 4) / 4))
    }

    input.value = renderScale.value.toString()
}

const blurInput = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement
    input.blur()
}

const onSpeedKeydown = (event: KeyboardEvent) => {
    event.stopPropagation()

    if (event.key === 'Enter') (event.currentTarget as HTMLInputElement).blur()
}

onMounted(() => {
    if (container.value) resizeObserver.observe(container.value)
    reload()
})

onUnmounted(() => {
    disposed = true
    revision++
    window.clearTimeout(timer)
    resizeObserver.disconnect()
    player?.dispose()
})
</script>

<template>
    <div ref="container" class="preview relative h-full w-full overflow-hidden">
        <div class="preview-viewport absolute overflow-hidden" :style="canvasStyle">
            <canvas
                ref="canvas"
                :key="canvasKey"
                class="absolute left-0 top-0 origin-top-left"
                :style="{
                    width: renderScale * 100 + '%',
                    height: renderScale * 100 + '%',
                    transform: 'scale(' + 1 / renderScale + ')',
                }"
            />

            <div
                v-if="status !== 'ready'"
                class="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white/75"
            >
                <template v-if="status === 'loading'">Loading Next Rush…</template>
                <template v-else>
                    <p>Could not load Next Rush preview.</p>
                    <button
                        class="rounded bg-button px-3 py-1 text-fg transition-colors hover:shadow-accent active:bg-accent active:text-button"
                        @click="reload"
                    >
                        Reload
                    </button>
                </template>
            </div>
        </div>
        <div
            v-if="!isPlaying"
            class="absolute right-1 top-1 flex max-h-full max-w-full flex-col items-end text-xs text-white"
        >
            <button
                class="rounded bg-black/70 px-2 py-1"
                :aria-expanded="showControls"
                @click="showControls = !showControls"
            >
                Next Rush {{ showControls ? '▴' : '▾' }}
            </button>
            <div
                v-if="showControls"
                class="flex max-w-full flex-col items-end gap-1 overflow-auto rounded bg-black/75 px-2 py-1"
            >
                <div class="flex max-w-full items-center gap-2">
                    <span>Speed</span>
                    <input
                        v-model.number="noteSpeed"
                        class="w-20 min-w-0"
                        type="range"
                        min="1"
                        max="12"
                        step="0.05"
                    />
                    <input
                        class="number-input w-10 rounded bg-black/30 px-1 text-right"
                        type="number"
                        min="1"
                        max="12"
                        step="0.01"
                        :value="noteSpeed"
                        @change="onSpeedChange"
                        @keydown="onSpeedKeydown"
                    />
                </div>
                <div class="flex max-w-full items-center gap-2">
                    <span>Quality</span>
                    <input
                        v-model.number="renderScale"
                        class="w-20 min-w-0"
                        type="range"
                        min="0.25"
                        max="2"
                        step="0.25"
                    />
                    <input
                        class="number-input w-10 rounded bg-black/30 px-1 text-right"
                        type="number"
                        min="0.25"
                        max="2"
                        step="0.25"
                        :value="renderScale"
                        @change="onScaleChange"
                        @keydown="onSpeedKeydown"
                    />
                </div>
                <label class="flex cursor-pointer items-center gap-2">
                    <span>Lock 16:9</span>
                    <input v-model="lockAspectRatio" type="checkbox" @change="blurInput" />
                </label>
                <label class="flex cursor-pointer items-center gap-2">
                    <span>Effects</span>
                    <input v-model="showEffects" type="checkbox" @change="blurInput" />
                </label>
                <label class="flex cursor-pointer items-center gap-2">
                    <span>Antialias</span>
                    <input v-model="antialias" type="checkbox" @change="blurInput" />
                </label>
                <label class="flex cursor-pointer items-center gap-2">
                    <span>Canvas 2D</span>
                    <input v-model="canvas2d" type="checkbox" @change="blurInput" />
                </label>
            </div>
        </div>
    </div>
</template>

<style scoped>
.preview-viewport {
    background: url('./bg.png') center / cover no-repeat;
}

.number-input {
    appearance: textfield;
}

.number-input::-webkit-outer-spin-button,
.number-input::-webkit-inner-spin-button {
    margin: 0;
    appearance: none;
}
</style>
