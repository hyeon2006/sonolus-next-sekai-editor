import type { GroupId } from './groups'
import type { StageId } from './stages'

export type NoteType = 'default' | 'trace' | 'anchor' | 'damage' | 'forceTick' | 'forceNonTick'

export type FlickDirection =
    'none' | 'up' | 'upLeft' | 'upRight' | 'down' | 'downLeft' | 'downRight'

export type NoteColor =
    'default' | 'neutral' | 'red' | 'green' | 'blue' | 'yellow' | 'purple' | 'cyan' | 'black'

export type NoteSfx =
    | 'default'
    | 'none'
    | 'normalTap'
    | 'criticalTap'
    | 'normalFlick'
    | 'criticalFlick'
    | 'normalTrace'
    | 'criticalTrace'
    | 'normalTick'
    | 'criticalTick'
    | 'damage'

export type ConnectorType = 'active' | 'guide' | 'damage'

export const connectorEaseCodes = {
    none: 0,
    linear: 1,
    in: 2,
    out: 3,
    inOut: 4,
    outIn: 5,
    inSine: 6,
    outSine: 7,
    inOutSine: 8,
    outInSine: 9,
} as const

export type ConnectorEase = keyof typeof connectorEaseCodes

export type ConnectorColor =
    'default' | 'neutral' | 'red' | 'green' | 'blue' | 'yellow' | 'purple' | 'cyan' | 'black'

export type ConnectorLayer = 'top' | 'bottom' | 'under' | 'over'

export type ConnectorPresentation = 'default' | 'fullscreen'

export type NoteObject = {
    groupId: GroupId
    stageId: StageId
    beat: number
    noteType: NoteType
    isAttached: boolean
    left: number
    size: number
    isCritical: boolean
    flickDirection: FlickDirection
    noteColor: NoteColor
    isFake: boolean
    sfx: NoteSfx
    isConnectorSeparator: boolean
    connectorType: ConnectorType
    connectorEase: ConnectorEase
    connectorColor: ConnectorColor
    connectorIsFake: boolean
    connectorActiveIsCritical: boolean
    connectorGuideAlpha: number
    connectorLayer: ConnectorLayer
    connectorIsPassThrough: boolean
    connectorPresentation: ConnectorPresentation
}
