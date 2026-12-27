import { type BaseEntity } from '.'
import type { BpmObject } from '../../chart/bpm'

export type BpmEntity = BaseEntity &
    BpmObject & {
        type: 'bpm'
    }

export const toBpmEntity = (object: BpmObject): BpmEntity => ({
    type: 'bpm',
    hitbox: {
        lane: 6.5,
        beat: object.beat,
        w: 0.5,
        h: 0.4,
    },

    beat: object.beat,
    bpm: object.bpm,
    meter: object.meter,
})
