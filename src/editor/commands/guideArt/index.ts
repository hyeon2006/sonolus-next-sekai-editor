import type { Command } from '..'
import { i18n } from '../../../i18n'
import { showModal } from '../../../modals'
import { notify } from '../../notification'
import { switchToolTo } from '../../tools'
import { prepareGuideArtPlacement } from '../../tools/guideArt'
import GuideArtModal from '../../utilities/guideArt/GuideArtModal.vue'
import UtilitiesIcon from '../utilities/UtilitiesIcon.vue'

export const guideArt: Command = {
    title: () => i18n.value.tools.guideArt.title,
    icon: {
        is: UtilitiesIcon,
    },

    execute: () => openGuideArt(),
}

export const openGuideArt = async (closeUtilities?: () => void) => {
    const prepared = await showModal(GuideArtModal, {})
    if (!prepared) return

    prepareGuideArtPlacement(prepared)
    closeUtilities?.()
    switchToolTo('guideArt')
    notify(() => i18n.value.utilities.guideArt.ready)
}
