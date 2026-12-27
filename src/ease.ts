export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'outIn' | 'none'

export type SineEase = 'inSine' | 'outSine' | 'inOutSine' | 'outInSine'

export const ease = (type: Ease | SineEase, x: number) => {
    switch (type) {
        case 'linear':
            return x
        case 'in':
            return x * x
        case 'out':
            return 1 - (1 - x) * (1 - x)
        case 'inOut':
            return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) * (-2 * x + 2)) / 2
        case 'outIn':
            return x < 0.5
                ? 0.5 - 0.5 * (1 - 2 * x) * (1 - 2 * x)
                : 0.5 + 0.5 * (2 * x - 1) * (2 * x - 1)
        case 'inSine':
            return 1 - Math.cos((Math.PI * x) / 2)
        case 'outSine':
            return Math.sin((Math.PI * x) / 2)
        case 'inOutSine':
            return (1 - Math.cos(Math.PI * x)) / 2
        case 'outInSine':
            return x < 0.5 ? Math.sin(Math.PI * x) / 2 : 1 - Math.sin(Math.PI * x) / 2
        case 'none':
            return 0
    }
}
